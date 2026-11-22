// Retry transport failures with the exact same request body/request ID.
export async function deskRequest(
  url: string,
  init: RequestInit = {},
  options: {
    attempts?: number;
    timeoutMs?: number;
    wait?: (ms: number) => Promise<void>;
  } = {},
) {
  const {
    attempts = 3,
    timeoutMs = 10000,
    wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  } = options;
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort(init.signal?.reason);
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      )
        return response;
      if (attempt + 1 >= attempts) return response;
      await response.body?.cancel();
    } catch (error) {
      if (init.signal?.aborted || attempt + 1 >= attempts) throw error;
    } finally {
      clearTimeout(timeout);
      init.signal?.removeEventListener("abort", abort);
    }
    await wait(300 * (attempt + 1));
    if (init.signal?.aborted) throw init.signal.reason;
  }
}
