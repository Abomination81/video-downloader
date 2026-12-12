import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HelperError, native } from '../extension/lib/native';
import { ChromeDownloads } from '../extension/lib/downloads';

vi.mock('../extension/lib/native', () => ({
  native: vi.fn(),
  HelperError: class extends Error { constructor(public code: string, message: string) { super(message); } },
}));

const id = 'a'.repeat(32);
const message = 'Some frames were lost during processing. No incomplete file was saved.';
let local: Record<string, unknown>;
let session: Record<string, unknown>;
beforeEach(() => {
  vi.useFakeTimers();
  local = {}; session = {};
  const event = () => ({ addListener: vi.fn() });
  vi.stubGlobal('chrome', {
    alarms: { onAlarm: event(), create: vi.fn(), clear: vi.fn() },
    downloads: { onChanged: event(), search: vi.fn(), download: vi.fn(), cancel: vi.fn() },
    runtime: { id: 'toolkit', onStartup: event() },
    action: { setBadgeText: vi.fn() },
    storage: {
      local: { get: async () => local, set: async (data: object) => { Object.assign(local, data); } },
      session: { get: async () => session },
    },
  });
  vi.mocked(native).mockResolvedValue({ jobs: [{ id, state: 'error', title: 'Video', progress: 100, filename: null, error: message, detail: 'frames_missing', created: 1 }] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('surfaces processing failures once and retains the error badge after polling stops', async () => {
  const report = vi.fn(async (error: unknown) => { session.lastError = { message: (error as Error).message }; });
  const downloads = new ChromeDownloads(report);
  await downloads.track(id);
  await downloads.wake();
  expect(report).toHaveBeenCalledOnce();
  expect(report.mock.calls[0]![0]).toMatchObject({ message });
  expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
  expect(chrome.downloads.download).not.toHaveBeenCalled();
  expect(local.pendingChromeDownloads).toEqual([]);
  await downloads.wake();
  expect(report).toHaveBeenCalledOnce();
  expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
});

it('keeps an unread failure visible when another pending download finishes', async () => {
  session.lastError = { message };
  const downloads = new ChromeDownloads(async () => {});
  vi.mocked(native).mockResolvedValue({ jobs: [{ id, state: 'done', title: 'Video', progress: 100, filename: 'video.mp4', error: null, detail: null, created: 1 }] });
  await downloads.track(id);
  await downloads.wake();
  expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
});

const ready = { id, state: 'ready', title: 'Video', progress: 100, filename: null, error: null, detail: null, created: 1 };
const file = { url: 'http://127.0.0.1:10000/video/' + 'x'.repeat(43) + '/file', filename: 'Video 2026-12-04 13-00-00 aaaaaa.mp4' };

it('reconciles a lost finish reply against the same Chrome file instead of asking for another save', async () => {
  local.pendingChromeDownloads = [{ jobId: id, downloadId: 19, attempts: 1, ...file }];
  const report = vi.fn();
  let attempts = 0;
  vi.mocked(native).mockImplementation(async type => {
    if (type === 'finish' && ++attempts === 1) throw new HelperError('helper_missing', 'Disconnected');
    return type === 'jobs' ? { jobs: [{ ...ready, state: attempts >= 2 ? 'done' : 'ready' }] } : {};
  });
  vi.spyOn(chrome.downloads, 'search').mockImplementation(async () => [{id: 19, byExtensionId: 'toolkit', url: file.url, state: 'complete', filename: '/Downloads/' + file.filename}]);
  const downloads = new ChromeDownloads(report);
  await downloads.wake();
  await downloads.wake();
  expect(attempts).toBe(2);
  expect(native).not.toHaveBeenCalledWith('pause-save', expect.anything());
  expect(chrome.downloads.download).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  expect(local.pendingChromeDownloads).toEqual([]);
});

it('one repeated queue record cannot launch a second copy', async () => {
  local.pendingChromeDownloads = [{ jobId: id, attempts: 0 }, { jobId: id, attempts: 1, downloadId: 7, ...file }];
  vi.mocked(native).mockImplementation(async type => type === 'prepare' ? file : {jobs: [ready]});
  vi.spyOn(chrome.downloads, 'search').mockImplementation(async query => query.id === 7 ? [{id: 7, byExtensionId: 'toolkit', url: file.url, state: 'in_progress'}] : []);
  await new ChromeDownloads(vi.fn()).wake();
  expect(chrome.downloads.download).not.toHaveBeenCalled();
  expect(local.pendingChromeDownloads).toHaveLength(1);
});

it('offers an untracked prepared file and serializes repeated save clicks', async () => {
  const downloads = new ChromeDownloads(vi.fn());
  expect(await downloads.decorate([ready])).toMatchObject([{ state: 'awaiting_save' }]);
  vi.mocked(native).mockImplementation(async (type) => type === 'prepare' ? file : { jobs: [ready] });
  vi.spyOn(chrome.downloads, 'search').mockImplementation(async () => []);
  vi.spyOn(chrome.downloads, 'download').mockImplementation(async () => 7);
  await Promise.all([downloads.retry(id), downloads.retry(id)]);
  await downloads.wake();
  expect(vi.mocked(native).mock.calls.filter(([type]) => type === 'prepare')).toHaveLength(1);
  expect(chrome.downloads.download).toHaveBeenCalledOnce();
  expect(native).toHaveBeenCalledWith('pause-save', { jobId: id });
});

it('reports a retained transfer failure only once and separates it from an expired file', async () => {
  const job = { ...ready, state: 'error', detail: 'unverified_transfer', error: 'File verification failed.' };
  vi.mocked(native).mockResolvedValue({ jobs: [job] });
  const report = vi.fn();
  const downloads = new ChromeDownloads(report);
  await downloads.track(id);
  await downloads.wake();
  await downloads.wake();
  expect(report).toHaveBeenCalledOnce();
  expect(await downloads.decorate([job])).toMatchObject([{ state: 'save_error' }]);
  expect(await downloads.decorate([{ ...job, detail: 'save_expired' }])).toMatchObject([{ state: 'error' }]);
});

it('keeps valid transfers usable alongside old or malformed entries', async () => {
  const jobs = Array.from({ length: 51 }, (_, index) => ({ ...ready, id: index.toString(16).padStart(32, '0'), state: 'downloading' }));
  local.pendingChromeDownloads = [null, ...jobs.map(job => ({ jobId: job.id, attempts: 0 }))];
  vi.mocked(native).mockResolvedValue({ jobs });
  const report = vi.fn();
  await new ChromeDownloads(report).wake();
  expect(local.pendingChromeDownloads).toHaveLength(51);
  expect(report).not.toHaveBeenCalled();
});

it('leaves unrelated Chrome downloads alone when a stored ID no longer matches', async () => {
  local.pendingChromeDownloads = [{ jobId: id, downloadId: 7, attempts: 1, error: 'Save failed', ...file }];
  vi.mocked(native).mockResolvedValue({ jobs: [ready] });
  vi.spyOn(chrome.downloads, 'search').mockImplementation(async () => [{ id: 7, state: 'in_progress', url: 'https://example.org/other.mp4' }]);
  const downloads = new ChromeDownloads(vi.fn());
  await downloads.cancel(id);
  expect(chrome.downloads.cancel).not.toHaveBeenCalled();
  expect(native).toHaveBeenCalledWith('cancel', { jobId: id });
  await downloads.wake();
  expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
});

it('can cancel an owned transfer after Chrome starts it but before its ID is stored', async () => {
  local.pendingChromeDownloads = [{ jobId: id, attempts: 0, ...file }];
  vi.mocked(native).mockResolvedValue({ jobs: [{ ...ready, state: 'finalizing' }] });
  vi.spyOn(chrome.downloads, 'search').mockImplementation(async () => [{ id: 42, state: 'in_progress', byExtensionId: 'toolkit', url: file.url }]);
  const downloads = new ChromeDownloads(vi.fn());
  await downloads.cancel(id);
  expect(chrome.downloads.cancel).toHaveBeenCalledWith(42);
  expect(native).toHaveBeenCalledWith('cancel', { jobId: id });
});
