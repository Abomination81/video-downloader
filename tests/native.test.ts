import { afterEach, expect, it, vi } from 'vitest';
import { native } from '../extension/lib/native';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('replaces a stuck connection while the UI keeps polling', async () => {
  vi.useFakeTimers();
  const makePort = () => ({ postMessage: vi.fn(), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } });
  const stale = makePort(), fresh = makePort();
  vi.stubGlobal('chrome', { runtime: { connectNative: vi.fn().mockReturnValueOnce(stale).mockReturnValue(fresh) } });
  const first = expect(native('jobs')).rejects.toMatchObject({ code: 'helper_timeout' });
  await vi.advanceTimersByTimeAsync(14500);
  const other = native('jobs').catch(error => error.code);
  await vi.advanceTimersByTimeAsync(500);
  await first;
  expect(stale.disconnect).toHaveBeenCalledOnce();
  expect(await other).toBe('helper_timeout');
  const next = native('jobs');
  const { id } = fresh.postMessage.mock.calls[0]![0];
  fresh.onMessage.addListener.mock.calls[0]![0]({ id, ok: true, result: {jobs: []} });
  await expect(next).resolves.toEqual({jobs: []});
  await vi.advanceTimersByTimeAsync(30000);
});

it('closes an idle native connection after a timeout and ignores a late disconnect on reconnect', async () => {
  vi.useFakeTimers();
  function port() {
    return { postMessage: vi.fn(), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } };
  }
  const oldPort = port();
  const newPort = port();
  const connectNative = vi.fn().mockReturnValueOnce(oldPort).mockReturnValueOnce(newPort);
  vi.stubGlobal('chrome', { runtime: { connectNative } });
  const timeout = expect(native('jobs')).rejects.toMatchObject({ code: 'helper_timeout' });
  await vi.advanceTimersByTimeAsync(15000);
  await timeout;
  await vi.advanceTimersByTimeAsync(30000);
  expect(oldPort.disconnect).toHaveBeenCalledOnce();
  const second = native('ping');
  oldPort.onDisconnect.addListener.mock.calls[0]![0]();
  const { id } = newPort.postMessage.mock.calls[0]![0];
  newPort.onMessage.addListener.mock.calls[0]![0]({ id, ok: true, result: 'ready' });
  await expect(second).resolves.toBe('ready');
  await vi.advanceTimersByTimeAsync(30000);
  expect(newPort.disconnect).toHaveBeenCalledOnce();
});

it('reuses the launch key exactly once if the start reply is lost', async () => {
  vi.useFakeTimers();
  const makePort = () => ({ postMessage: vi.fn(), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } });
  const old = makePort(), fresh = makePort();
  const connectNative = vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(fresh);
  vi.stubGlobal('chrome', { runtime: { connectNative } });
  const requestId = crypto.randomUUID();
  const pending = native('start', { requestId });
  old.onDisconnect.addListener.mock.calls[0]![0]();
  await vi.advanceTimersByTimeAsync(0);
  const second = fresh.postMessage.mock.calls[0]![0];
  expect(second.requestId).toBe(requestId);
  expect(second.id).not.toBe(old.postMessage.mock.calls[0]![0].id);
  fresh.onMessage.addListener.mock.calls[0]![0]({ id: second.id, ok: true, result: {jobId: 'one'} });
  await expect(pending).resolves.toEqual({jobId: 'one'});
  expect(connectNative).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(30000);
});
