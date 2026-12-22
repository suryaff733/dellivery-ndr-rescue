export interface KeepAwakeStatus {
  startedAt: string; // when this server process started: unchanged = it has not slept or restarted
  lastPingAt: string | null;
  lastPingOk: boolean | null;
}

/**
 * Render's free plan stops the server after 15 minutes without incoming requests. Calling our own
 * public address goes out and back in through Render, so it counts as one. Render sets
 * RENDER_EXTERNAL_URL itself; anywhere else it is missing and nothing is pinged.
 */
export function startKeepAwake(url = process.env.RENDER_EXTERNAL_URL, everyMs = 10 * 60_000, fetchImpl: typeof fetch = fetch) {
  const status: KeepAwakeStatus = { startedAt: new Date().toISOString(), lastPingAt: null, lastPingOk: null };
  if (!url) return { status, stop: () => {} };
  const timer = setInterval(async () => {
    try {
      status.lastPingOk = (await fetchImpl(`${url}/health`, { signal: AbortSignal.timeout(30_000) })).ok;
    } catch {
      status.lastPingOk = false; // the next one is soon enough
    }
    status.lastPingAt = new Date().toISOString();
  }, everyMs);
  timer.unref();
  return { status, stop: () => clearInterval(timer) };
}
