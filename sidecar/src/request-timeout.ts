export const REQUEST_TIMEOUT_MS = 30_000;

export function timeoutSignal(ms = REQUEST_TIMEOUT_MS): AbortSignal {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(new DOMException(`no answer in ${Math.round(ms / 1000)} s`, "TimeoutError")), ms);
  (t as { unref?: () => void }).unref?.();
  return c.signal;
}
