import { z } from 'zod';
import { HelperError, native } from './native';
import { defaults, jobSchema, settingsSchema } from './schema';

const downloadId = z.number().int().nonnegative();
const jobId = z.string().regex(/^[a-f0-9]{32}$/);
const entrySchema = z.object({ id: downloadId, requestId: z.string().uuid(), jobId: jobId.optional() }).strict();
const KEY = 'savedImagesToClean', SEEN = 'cleanedImageDownloads', ALARM = 'clean-saved-images';

function readQueue(data: Record<string, unknown>) {
  const entries = new Map<number, z.infer<typeof entrySchema>>();
  const pending = data[KEY];
  for (const raw of Array.isArray(pending) ? pending : []) {
    const item = entrySchema.safeParse(raw);
    if (item.success && (!entries.has(item.data.id) || item.data.jobId)) entries.set(item.data.id, item.data);
  }
  const history = data[SEEN];
  const seen: number[] = Array.isArray(history) ? history.filter(id => downloadId.safeParse(id).success).slice(-500) : [];
  return { pending: [...entries.values()], seen };
}

function eligible(item?: chrome.downloads.DownloadItem) {
  return item && item.state === 'complete' && item.byExtensionId !== chrome.runtime.id &&
    (/^image\//i.test(item.mime) || /\.(?:jpe?g|png|webp|gif|tiff?|avif|heic|heif|jxl|svg)$/i.test(item.filename));
}

export class SavedImages {
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private report: (error: unknown) => Promise<void>) {
    chrome.downloads.onChanged.addListener((change) => { if (change.state?.current === 'complete') void this.observe(change.id); });
    chrome.downloads.onCreated.addListener((item) => { if (item.state === 'complete') void this.observe(item.id); });
    chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === ALARM) void this.wake(); });
    chrome.runtime.onStartup.addListener(() => void this.wake());
    void this.wake();
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private async observe(id: number) {
    await this.serial(async () => {
      const data = await chrome.storage.local.get(['settings', KEY, SEEN]);
      if (!settingsSchema.parse({ ...defaults, ...(data.settings as object ?? {}) }).cleanImages) return;
      const [item] = await chrome.downloads.search({ id });
      if (!eligible(item)) return;
      const {pending, seen} = readQueue(data);
      if (pending.some((r) => r.id === id) || seen.includes(id)) return;
      pending.push({ id, requestId: crypto.randomUUID() });
      await chrome.storage.local.set({ [KEY]: pending });
    }).catch((error) => this.report(error));
    void this.wake();
  }
  wake() {
    return this.serial(async () => {
      clearTimeout(this.timer);
      const data = await chrome.storage.local.get([KEY, SEEN, 'settings']);
      const {pending, seen} = readQueue(data);
      if (!pending.length) { await chrome.alarms.clear(ALARM); return; }
      await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
      const enabled = settingsSchema.parse({ ...defaults, ...(data.settings as object ?? {}) }).cleanImages;
      const jobs = pending.some(item => item.jobId) ? z.object({ jobs: z.array(jobSchema) }).parse(await native('jobs')).jobs : [];
      const remaining: typeof pending = [];
      let full = false;
      for (const item of pending) {
        if (!item.jobId) {
          if (!enabled || seen.includes(item.id)) { seen.push(item.id); continue; }
          if (full) { remaining.push(item); continue; }
          const [download] = await chrome.downloads.search({ id: item.id });
          if (!download || !eligible(download)) { seen.push(item.id); continue; }
          try {
            const result = z.object({ jobId }).parse(await native('clean-image', { requestId: item.requestId, path: download.filename }));
            item.jobId = result.jobId;
            await chrome.storage.local.set({ [KEY]: pending });
          } catch (error) {
            if (error instanceof HelperError && error.code === 'queue_full') { full = true; remaining.push(item); continue; }
            throw error;
          }
          remaining.push(item);
        } else {
          const job = jobs.find((j) => j.id === item.jobId);
          if (job && !['done', 'error', 'cancelled', 'interrupted'].includes(job.state)) remaining.push(item);
          else {
            seen.push(item.id);
            if (job?.state === 'error' || job?.state === 'interrupted') await this.report(new HelperError('image_cleanup_failed', job.error ?? 'The image was saved, but its metadata could not be cleaned.'));
          }
        }
      }
      await chrome.storage.local.set({ [KEY]: remaining, [SEEN]: seen.slice(-500) });
      if (remaining.length) this.timer = setTimeout(() => void this.wake(), 1500); else await chrome.alarms.clear(ALARM);
    }).catch((error) => this.report(error));
  }
}
