import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const workerSource = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
const CURRENT_CACHE = "invoicer-offline-v3";

type Listener = (event: Record<string, unknown>) => void;

function response(overrides: Record<string, unknown> = {}) {
  const value = {
    ok: true,
    redirected: false,
    type: "basic",
    body: "response",
    ...overrides,
  };
  return { ...value, clone: () => ({ ...value }) };
}

function request(path: string, overrides: Record<string, unknown> = {}) {
  return {
    url: `https://kirei.test${path}`,
    method: "GET",
    mode: "cors",
    headers: new Headers(),
    ...overrides,
  };
}

function harness(fetchImpl = vi.fn(async () => response())) {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, Map<unknown, unknown>>();
  const deleted: string[] = [];

  const cacheFor = (name: string) => {
    let entries = stores.get(name);
    if (!entries) {
      entries = new Map();
      stores.set(name, entries);
    }
    return {
      match: vi.fn(async (key: unknown) => entries?.get(key)),
      put: vi.fn(async (key: unknown, value: unknown) => { entries?.set(key, value); }),
    };
  };

  const caches = {
    open: vi.fn(async (name: string) => cacheFor(name)),
    keys: vi.fn(async () => [...stores.keys()]),
    delete: vi.fn(async (name: string) => { deleted.push(name); return stores.delete(name); }),
  };
  const self = {
    location: { origin: "https://kirei.test" },
    clients: { claim: vi.fn() },
    skipWaiting: vi.fn(),
    addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
  };

  runInNewContext(workerSource, { self, caches, fetch: fetchImpl, URL, Promise, Error });

  return { listeners, stores, caches, deleted, fetchImpl };
}

async function lifecycle(listener: Listener) {
  let pending: Promise<unknown> | undefined;
  listener({ waitUntil: (promise: Promise<unknown>) => { pending = promise; } });
  await pending;
}

function fetchEvent(listener: Listener, req: ReturnType<typeof request>) {
  let pending: Promise<unknown> | undefined;
  listener({ request: req, respondWith: (promise: Promise<unknown>) => { pending = promise; } });
  return pending;
}

describe("service worker behavior", () => {
  it("rejects installation when the fallback is an error, redirect or opaque", async () => {
    for (const invalid of [
      response({ ok: false }),
      response({ redirected: true }),
      response({ type: "opaque" }),
    ]) {
      const h = harness(vi.fn(async () => invalid));
      await expect(lifecycle(h.listeners.get("install")!)).rejects.toThrow("could not be validated");
      expect(h.stores.get(CURRENT_CACHE)?.size ?? 0).toBe(0);
    }
  });

  it("installs only the offline document into the current cache", async () => {
    const h = harness();
    await lifecycle(h.listeners.get("install")!);
    expect([...h.stores.get(CURRENT_CACHE)!.keys()]).toEqual(["/offline.html"]);
  });

  it("does not intercept excluded request classes", () => {
    const h = harness();
    const excluded = [
      request("/dashboard", { method: "POST" }),
      { ...request("/dashboard"), url: "https://other.test/dashboard" },
      request("/api"),
      request("/api/customers"),
      request("/auth"),
      request("/auth/login"),
      request("/dashboard?_rsc=abc"),
      request("/dashboard", { headers: new Headers({ Rsc: "1" }) }),
      request("/dashboard", { headers: new Headers({ Accept: "text/x-component" }) }),
      request("/dashboard", { headers: new Headers({ "Next-Router-Prefetch": "1" }) }),
      request("/dashboard", { headers: new Headers({ "X-Middleware-Prefetch": "1" }) }),
    ];

    for (const req of excluded) {
      expect(fetchEvent(h.listeners.get("fetch")!, req)).toBeUndefined();
    }
  });

  it("falls back only to the current owned cache for rejected navigation", async () => {
    const h = harness(vi.fn(async () => { throw new TypeError("offline"); }));
    const currentFallback = response({ body: "current" });
    h.stores.set(CURRENT_CACHE, new Map([["/offline.html", currentFallback]]));
    h.stores.set("unrelated-cache", new Map([["/offline.html", response({ body: "unrelated" })]]));

    const result = await fetchEvent(h.listeners.get("fetch")!, request("/customers", { mode: "navigate" }));
    expect(result).toBe(currentFallback);
  });

  it("caches only successful nonredirected non-opaque static responses", async () => {
    for (const [candidate, expectedSize] of [
      [response(), 1],
      [response({ ok: false }), 0],
      [response({ redirected: true }), 0],
      [response({ type: "opaque" }), 0],
    ] as const) {
      const h = harness(vi.fn(async () => candidate));
      await fetchEvent(h.listeners.get("fetch")!, request("/_next/static/chunk.js"));
      expect(h.stores.get(CURRENT_CACHE)?.size ?? 0).toBe(expectedSize);
    }
  });

  it("purges only older invoicer caches and leaves current/unrelated caches", async () => {
    const h = harness();
    h.stores.set("invoicer-v2", new Map());
    h.stores.set("invoicer-old", new Map());
    h.stores.set(CURRENT_CACHE, new Map());
    h.stores.set("another-product", new Map());

    await lifecycle(h.listeners.get("activate")!);
    expect(h.deleted.sort()).toEqual(["invoicer-old", "invoicer-v2"]);
    expect([...h.stores.keys()].sort()).toEqual(["another-product", CURRENT_CACHE].sort());
  });
});
