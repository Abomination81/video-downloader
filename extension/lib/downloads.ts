import { z } from 'zod';
import { HelperError, native } from './native';
import { jobSchema, type Job } from './schema';

const jobId = z.string().regex(/^[0-9a-f]{32}$/);
const transferUrl = z.string().max(1024).refine((value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' && u.hostname === '127.0.0.1' && !!u.port && !u.username && !u.password && !u.search && !u.hash && /^\/video\/[A-Za-z0-9_-]{43}\//.test(u.pathname);
  } catch { return false; }
});
const prepared = z.object({ url: transferUrl, filename: z.string().max(200).regex(/^(?:Video|Audio|Image) [\d -]+ [a-f0-9]{6}\.(?:mp4|mp3|jpg|png|webp|gif|tiff|avif|heic|heif|jxl|svg)$/) }).strict();
const record = z.object({ jobId, url: transferUrl.optional(), filename: z.string().max(200).optional(), downloadId: z.number().int().nonnegative().optional(), attempts: z.number().int().min(0).max(3).default(0), reconnects: z.number().int().min(0).max(2).optional(), error: z.string().max(400).optional() }).strict();
type Record = z.infer<typeof record>;
const retryableErrors = new Set(['chrome_save_failed', 'unverified_transfer', 'transfer_failed']);
const key = 'pendingChromeDownloads';
const alarm = 'finish-video-downloads';

/** IDs and local transfer capabilities only. Never persist site URLs or cookies. */
export class ChromeDownloads {
  private sequence: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private report: (error: unknown) => Promise<void>) {
    chrome.alarms.onAlarm.addListener((value) => { if (value.name === alarm) void this.wake(); });
    chrome.downloads.onChanged.addListener((change) => { if (change.state || change.error) void this.wake(change.id); });
    chrome.runtime.onStartup.addListener(() => void this.wake());
    void this.wake();
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.sequence.then(fn);
    this.sequence = next.catch(() => undefined);
    return next;
  }
  private async read() {
    const data = await chrome.storage.local.get(key);
    const entries: unknown[] = Array.isArray(data[key]) ? data[key] : [];
    const unique = new Map<string, Record>();
    const rank = (item: Record) => item.downloadId !== undefined ? 3 : item.error ? 2 : item.url ? 1 : 0;
    for (const entry of entries) {
      const parsed = record.safeParse(entry);
      if (!parsed.success) continue;
      const item = parsed.data;
      if (item.downloadId !== undefined && !item.url) item.error ??= 'Chrome lost the transfer address. Check your download folder before saving again.';
      const previous = unique.get(item.jobId);
      if (!previous || rank(item) > rank(previous)) unique.set(item.jobId, item);
    }
    return [...unique.values()];
  }
  private async write(values: Record[]) { await chrome.storage.local.set({ [key]: values }); }
  private async findDownload(item: Record) {
    if (!item.url) return undefined;
    const matches = await chrome.downloads.search(item.downloadId === undefined ? { url: item.url } : { id: item.downloadId });
    return matches.find((download) => download.byExtensionId === chrome.runtime.id && download.url === item.url);
  }
  async track(id: string) {
    await this.serial(async () => {
      const values = await this.read();
      if (!values.some((r) => r.jobId === id)) values.push({ jobId: jobId.parse(id), attempts: 0 });
      await this.write(values);
      await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
    });
    void this.wake();
  }
  async retry(id: string) {
    await this.serial(async () => {
      const values = await this.read();
      const existing = values.find((item) => item.jobId === id);
      if (existing && !existing.error) {
        const { jobs } = z.object({ jobs: z.array(jobSchema) }).parse(await native('jobs'));
        const job = jobs.find((entry) => entry.id === id);
        if (job?.state !== 'error' || !retryableErrors.has(job.detail ?? '')) return;
      }
      const value = prepared.parse(await native('prepare', { jobId: jobId.parse(id) }));
      await this.write([...values.filter((r) => r.jobId !== id), { jobId: id, attempts: 0, ...value }]);
      await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
    });
    void this.wake();
    return {};
  }
  async cancel(id: string) {
    const result = await this.serial(async () => {
      const values = await this.read();
      const item = values.find((r) => r.jobId === id);
      if (item?.url) {
        let download = await this.findDownload(item);
        if (download?.state === 'in_progress') {
          try { await chrome.downloads.cancel(download.id); }
          catch (error) {
            download = await this.findDownload(item);
            if (download?.state === 'in_progress') throw error;
          }
        }
        if (download?.state === 'complete' && !item.error) return native('finish', { jobId: id, path: download.filename });
      }
      const result = await native('cancel', { jobId: id });
      await this.write(values.filter((r) => r.jobId !== id));
      return result;
    });
    void this.wake();
    return result;
  }
  async decorate(jobs: Job[]) {
    const values = await this.read();
    return jobs.map((job) => {
      const item = values.find((r) => r.jobId === job.id);
      if (job.state === 'error' && retryableErrors.has(job.detail ?? '')) {
        return { ...job, state: 'save_error', error: item?.error ?? job.error };
      }
      if (job.state === 'ready' && !item) return { ...job, state: 'awaiting_save' };
      if (job.state === 'ready' && item?.error) return { ...job, state: 'save_error', error: item.error };
      return job;
    });
  }
  wake(changedId?: number) {
    return this.serial(async () => {
      const values = await this.read();
      if (changedId !== undefined && !values.some((item) => item.downloadId === changedId)) return;
      clearTimeout(this.timer);
      if (!values.length) {
        await chrome.alarms.clear(alarm);
        const { lastError } = await chrome.storage.session.get('lastError');
        await chrome.action.setBadgeText({ text: lastError ? '!' : '' });
        return;
      }
      await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
      try {
        const result = z.object({ jobs: z.array(jobSchema) }).parse(await native('jobs'));
        const remaining: Record[] = [];
        let failed = false;
        let retryPause = false;
        const pauseSave = async (id: string) => {
          try { await native('pause-save', { jobId: id }); }
          catch (error) {
            // Older helpers only know the local retry state. A connection
            // failure on a paired helper should retry on the persistent alarm.
            if (!(error instanceof HelperError && error.code === 'invalid_request')) retryPause = true;
          }
        };
        for (const item of values) {
          const job = result.jobs.find((j) => j.id === item.jobId);
          if (!job || ['done', 'cancelled', 'interrupted'].includes(job.state)) continue;
          if (job.state === 'error') {
            failed = true;
            if (!item.error) await this.report(new HelperError(job.detail ?? 'download_failed', job.error ?? 'The download could not finish. Open the toolkit to see its status.'));
            if (retryableErrors.has(job.detail ?? '')) {
              item.error ??= (job.error ?? 'Chrome’s saved file could not be verified. Choose Save file again.').slice(0, 400);
              remaining.push(item);
            }
            continue;
          }
          if (job.state === 'finalizing') {
            delete item.error;
            remaining.push(item);
            continue;
          }
          if (item.error) {
            if (job.state === 'ready') await pauseSave(item.jobId);
            remaining.push(item);
            continue;
          }
          if (job.state !== 'ready') { remaining.push(item); continue; }
          try {
            if (!item.url) {
              const value = prepared.parse(await native('prepare', { jobId: item.jobId }));
              item.url = value.url; item.filename = value.filename;
              // Persist before invoking Chrome. If the worker stops during the API
              // call, search by this unique URL instead of creating a duplicate.
              await this.write(values);
            }
            let download = await this.findDownload(item);
            if (!download) {
              if (item.downloadId !== undefined) throw new HelperError('download_missing', 'Chrome no longer has this download in its history. Check your download folder before saving the prepared copy again.');
              item.downloadId = await chrome.downloads.download({ url: item.url, filename: item.filename, saveAs: false, conflictAction: 'uniquify' });
              item.attempts++;
              await this.write(values);
              download = await this.findDownload(item);
            } else item.downloadId = download.id;
            if (download?.state === 'complete') await native('finish', { jobId: item.jobId, path: download.filename });
            else if (download?.state === 'interrupted') {
              if (download.error === 'USER_CANCELED') { await native('cancel', { jobId: item.jobId }); continue; }
              if (/^(NETWORK_|SERVER_)/.test(download.error ?? '') && item.attempts < 2) {
                delete item.url; delete item.downloadId; delete item.filename;
              } else throw new HelperError('chrome_save_failed', 'Chrome could not save this file. Check Chrome’s downloads for the reason, then choose Save file again.');
            }
            delete item.reconnects;
          } catch (error) {
            if (error instanceof HelperError && ['helper_timeout', 'helper_missing'].includes(error.code) && (item.reconnects ?? 0) < 2) {
              item.reconnects = (item.reconnects ?? 0) + 1;
              remaining.push(item);
              continue;
            }
            item.error = error instanceof HelperError ? error.message.slice(0, 400) : 'Chrome could not save the file. Check its download panel, then choose Save file again.';
            await this.write(values);
            await pauseSave(item.jobId);
            await this.report(new HelperError('chrome_save_failed', item.error));
          }
          remaining.push(item);
        }
        await this.write(remaining);
        const { lastError } = await chrome.storage.session.get('lastError');
        await chrome.action.setBadgeText({ text: failed || lastError || remaining.some((r) => r.error) ? '!' : remaining.length ? '↓' : '' });
        if (remaining.some((r) => !r.error)) this.timer = setTimeout(() => void this.wake(), 1500);
        else if (!retryPause) await chrome.alarms.clear(alarm);
      } catch (error) {
        await this.report(error);
        // The alarm retries after an interrupted native connection. Source
        // credentials remain exclusively in the independent download worker.
      }
    }).catch((error) => this.report(error));
  }
}
