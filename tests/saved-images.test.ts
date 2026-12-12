import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SavedImages } from '../extension/lib/saved-images';
import { HelperError, native } from '../extension/lib/native';

vi.mock('../extension/lib/native', async importOriginal => ({
  ...await importOriginal<typeof import('../extension/lib/native')>(), native: vi.fn()
}));

const entry = (id: number) => ({ id, requestId: crypto.randomUUID() });
let local: Record<string, unknown>;
beforeEach(() => {
  vi.useFakeTimers();
  local = {};
  const event = {addListener: vi.fn()};
  vi.stubGlobal('chrome', {
    storage: {local: {get: async () => local, set: async (data: object) => Object.assign(local, data)}},
    downloads: {onChanged: event, onCreated: event, search: vi.fn(async ({id}) => [{id, state:'complete', filename:'/Downloads/'+id+'.jpg', mime:'image/jpeg'}])},
    runtime: {id:'toolkit', onStartup:event}, alarms: {onAlarm:event, clear:vi.fn(), create:vi.fn()},
  });
  vi.mocked(native).mockImplementation(async type => {
    if (type === 'jobs') return {jobs: []};
    throw new HelperError('queue_full', 'Busy');
  });
});
afterEach(() => {vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();});

it('keeps a large image backlog usable and stops submitting once the helper is full', async () => {
  const items = Array.from({length:501}, (_, i)=>entry(i));
  local.savedImagesToClean = [null, ...items, items[0]];
  local.cleanedImageDownloads = [null, 'bad'];
  const report = vi.fn();
  await new SavedImages(report).wake();
  expect(report).not.toHaveBeenCalled();
  expect(local.savedImagesToClean).toEqual(items);
  // One attempt on startup and one on the explicit wake.
  expect(vi.mocked(native).mock.calls.filter(([type])=>type==='clean-image')).toHaveLength(2);
});

it('does not modify waiting images after cleanup is disabled', async () => {
  local.savedImagesToClean = [entry(31)];
  local.settings = {cleanImages:false};
  await new SavedImages(vi.fn()).wake();
  expect(local.savedImagesToClean).toEqual([]);
  expect(vi.mocked(native).mock.calls.some(([type])=>type==='clean-image')).toBe(false);
});
