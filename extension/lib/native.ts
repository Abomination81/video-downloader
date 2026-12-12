import { z } from 'zod';

const envelope = z.object({ id: z.string(), ok: z.boolean(), result: z.unknown().optional(), error: z.object({ code: z.string(), message: z.string() }).optional() });
export class HelperError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
let port: chrome.runtime.Port | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<string, { resolve: (x: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function disconnect(error: HelperError, closed = false) {
  const old = port;
  port = undefined;
  clearTimeout(idleTimer);
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.reject(error);
  }
  pending.clear();
  if (!closed) old?.disconnect();
}

function scheduleDisconnect() {
  clearTimeout(idleTimer);
  if (!port || pending.size) return;
  const idlePort = port;
  idleTimer = setTimeout(() => {
    if (port !== idlePort || pending.size) return;
    port = undefined;
    idlePort.disconnect();
  }, 30000);
}

function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative('com.video_downloader.helper');
  const current = port;
  port.onMessage.addListener((value: unknown) => {
    if (port !== current) return;
    const parsed = envelope.safeParse(value);
    if (!parsed.success) return;
    const msg = parsed.data;
    const item = pending.get(msg.id);
    if (!item) return;
    clearTimeout(item.timer); pending.delete(msg.id);
    scheduleDisconnect();
    if (msg.ok) item.resolve(msg.result);
    else item.reject(new HelperError(msg.error?.code ?? 'helper_error', msg.error?.message ?? 'The helper could not complete that action.'));
  });
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (port !== current) return;
    disconnect(new HelperError('helper_missing', reason?.includes('not found') ? 'Install the local helper to start downloading.' : 'The helper disconnected. Try again.'), true);
  });
  return port;
}
function send<T>(type: string, fields: Record<string, unknown>): Promise<T> {
  clearTimeout(idleTimer);
  const id = crypto.randomUUID();
  const message = { id, type, ...fields };
  if (new TextEncoder().encode(JSON.stringify(message)).length > 1024 * 1024) {
    scheduleDisconnect();
    return Promise.reject(new HelperError('request_too_large', 'This selection exceeds the helper’s size limit. Try a direct media link.'));
  }
  return new Promise((resolve, reject) => {
    // The broker processes requests in order. Polling must not keep a stuck
    // connection alive after the first unanswered request times out.
    const timer = setTimeout(() => disconnect(new HelperError('helper_timeout', 'The helper did not respond. Check setup and try again.')), 15000);
    pending.set(id, { resolve: (x) => resolve(x as T), reject, timer });
    try { connect().postMessage(message); }
    catch { disconnect(new HelperError('helper_missing', 'Install the local helper to start downloading.')); }
  });
}

export async function native<T = unknown>(type: string, fields: Record<string, unknown> = {}): Promise<T> {
  try { return await send<T>(type, fields); }
  catch (error) {
    // A worker may already be running when the reply is lost. The helper
    // deduplicates these launches by requestId, independent of the port ID.
    const launch = ['start', 'inspect', 'clean-image'].includes(type) && typeof fields.requestId === 'string';
    if ((launch || type === 'ping') && error instanceof HelperError && ['helper_missing', 'helper_timeout'].includes(error.code)) {
      return send<T>(type, fields);
    }
    throw error;
  }
}
