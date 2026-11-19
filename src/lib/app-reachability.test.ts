import { describe, expect, it, vi } from "vitest";
import {
  APP_REACHABILITY_MARKER,
  APP_REACHABILITY_PATH,
  beginReachabilityProbe,
  createReachabilityProbeState,
  invalidateReachabilityProbe,
  probeAppServer,
  settleReachabilityProbe,
} from "./app-reachability";

describe("app-server reachability probe", () => {
  it("uses a relative, credential-free, no-store request and exact marker", async () => {
    const fetchImpl = vi.fn(async () => new Response(APP_REACHABILITY_MARKER)) as typeof fetch;

    await expect(probeAppServer(fetchImpl)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      APP_REACHABILITY_PATH,
      expect.objectContaining({
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      }),
    );
  });

  it.each([
    ["wrong marker", new Response("another-app")],
    ["server error", new Response(APP_REACHABILITY_MARKER, { status: 503 })],
  ])("rejects %s", async (_label, response) => {
    const fetchImpl = vi.fn(async () => response) as typeof fetch;
    await expect(probeAppServer(fetchImpl)).resolves.toBe(false);
  });

  it("treats fetch failure as unavailable", async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError("unreachable"); }) as typeof fetch;
    await expect(probeAppServer(fetchImpl)).resolves.toBe(false);
  });

  it("bounds a hung request with an abort signal", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      })) as typeof fetch;

    const result = probeAppServer(fetchImpl, 50);
    await vi.advanceTimersByTimeAsync(50);
    await expect(result).resolves.toBe(false);
    vi.useRealTimers();
  });
});

describe("reachability probe lifecycle", () => {
  it("lets Strict Mode's second setup replace the cleaned-up first probe", () => {
    const state = createReachabilityProbeState();
    const first = beginReachabilityProbe(state);
    expect(first).not.toBeNull();

    // Development Strict Mode cleans up the first effect before setting it up
    // again. The old result must be stale, but must not retain the lease.
    invalidateReachabilityProbe(state);
    const second = beginReachabilityProbe(state);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);

    expect(settleReachabilityProbe(state, first!, true)).toBeNull();
    expect(state.inFlight).toBe(second);
    expect(settleReachabilityProbe(state, second!, true)).toEqual({ unavailable: false });
    expect(state.inFlight).toBeNull();
  });

  it("keeps one probe per live lifecycle", () => {
    const state = createReachabilityProbeState();
    const current = beginReachabilityProbe(state);
    expect(beginReachabilityProbe(state)).toBeNull();
    expect(settleReachabilityProbe(state, current!, false)).toEqual({ unavailable: true });
  });
});
