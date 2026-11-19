export const APP_REACHABILITY_PATH = "/app-reachability";
export const APP_REACHABILITY_MARKER = "kirei-app-server-v1";
export const APP_REACHABILITY_TIMEOUT_MS = 5_000;

type FetchLike = typeof fetch;

export interface ReachabilityProbeState {
  generation: number;
  inFlight: number | null;
}

export function createReachabilityProbeState(): ReachabilityProbeState {
  return { generation: 0, inFlight: null };
}

export function beginReachabilityProbe(state: ReachabilityProbeState): number | null {
  if (state.inFlight !== null) return null;
  const generation = ++state.generation;
  state.inFlight = generation;
  return generation;
}

export function invalidateReachabilityProbe(state: ReachabilityProbeState) {
  state.generation += 1;
  state.inFlight = null;
}

export function settleReachabilityProbe(
  state: ReachabilityProbeState,
  generation: number,
  reachable: boolean,
): { unavailable: boolean } | null {
  const isCurrent = state.generation === generation;
  if (state.inFlight === generation) state.inFlight = null;
  return isCurrent ? { unavailable: !reachable } : null;
}

export async function probeAppServer(
  fetchImpl: FetchLike = fetch,
  timeoutMs = APP_REACHABILITY_TIMEOUT_MS,
): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(APP_REACHABILITY_PATH, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "text/plain" },
      signal: controller.signal,
    });

    return (
      response.ok &&
      !response.redirected &&
      (await response.text()) === APP_REACHABILITY_MARKER
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
