import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
const offline = readFileSync(resolve(process.cwd(), "public/offline.html"), "utf8");
const registration = readFileSync(resolve(process.cwd(), "src/components/pwa-register.tsx"), "utf8");
const guard = readFileSync(resolve(process.cwd(), "src/components/app-server-guard.tsx"), "utf8");

describe("service-worker privacy policy", () => {
  it("installs only a validated generic fallback and fails closed", () => {
    expect(worker).toContain('const OFFLINE_URL = "/offline.html"');
    expect(worker).toContain('fetch(OFFLINE_URL, { cache: "reload", redirect: "error" })');
    expect(worker).toContain("!response.ok || response.redirected || response.type === \"opaque\"");
    expect(worker).not.toContain("addAll");
    expect(worker).not.toContain('"/dashboard"');
    expect(worker).not.toContain('cache.add("/"');
  });

  it("excludes the complete request matrix before respondWith", () => {
    for (const exclusion of [
      'request.method !== "GET"',
      "url.origin !== self.location.origin",
      'url.pathname === "/api"',
      'url.pathname.startsWith("/api/")',
      'url.pathname === "/auth"',
      'url.pathname.startsWith("/auth/")',
      'url.searchParams.has("_rsc")',
      'request.headers.get("rsc")',
      'includes("text/x-component")',
      'request.headers.get("next-router-prefetch")',
      'request.headers.get("x-middleware-prefetch")',
      'request.headers.get("purpose")',
      'request.headers.get("sec-purpose")',
    ]) {
      expect(worker).toContain(exclusion);
    }
    expect(worker.indexOf("request.method")).toBeLessThan(worker.indexOf("event.respondWith"));
  });

  it("uses network-only navigation and cache-first only for safe static responses", () => {
    expect(worker).toContain('request.mode === "navigate"');
    expect(worker).toContain("fetch(request).catch");
    const navigationBlock = worker.slice(
      worker.indexOf('if (request.mode === "navigate")'),
      worker.indexOf("// Only immutable"),
    );
    expect(navigationBlock).not.toContain("cache.put");
    expect(worker).toContain('url.pathname.startsWith("/_next/static/")');
    expect(worker).toContain("response.ok && !response.redirected && response.type !== \"opaque\"");
    expect(worker).not.toContain("caches.match(");
    expect(worker).toContain("cache.match(OFFLINE_URL)");
    expect(worker).toContain("cache.match(request)");
  });

  it("deletes only older Kirei-owned caches", () => {
    expect(worker).toContain('key.startsWith("invoicer-") && key !== CACHE');
  });

  it("keeps the fallback generic and script-free", () => {
    expect(offline).toContain("You’re offline");
    expect(offline).toContain('<a href="">Retry</a>');
    expect(offline).not.toMatch(/<script|onclick=|<form|<input/i);
    expect(offline).not.toMatch(/dashboard|invoice|customer|lead/i);
  });

  it("never registers in development and bypasses the update cache in production", () => {
    expect(registration).toContain('process.env.NODE_ENV !== "production"');
    expect(registration).toContain('key.startsWith("invoicer-")');
    expect(registration).toContain('updateViaCache: "none"');
  });

  it("fails closed while the initial reachability probe is pending", () => {
    expect(guard).toContain("const [unavailable, setUnavailable] = useState(true)");
    expect(guard).toContain("const [checking, setChecking] = useState(false)");
    expect(guard).toContain("onEscapeKeyDown={(event) => event.preventDefault()}");
    expect(guard).toContain("onOpenAutoFocus");
  });

  it("keeps reachability checks single-flight, debounced and stale-result safe", () => {
    expect(guard).toContain("beginReachabilityProbe(probeState.current)");
    expect(guard).toContain("settleReachabilityProbe(probeState.current");
    expect(guard).toContain("invalidateReachabilityProbe(probeState.current)");
    expect(guard).toContain("EVENT_DEBOUNCE_MS");
    expect(guard).toContain("PROBE_INTERVAL_MS = 60_000");
    for (const event of ["offline", "online", "focus", "visibilitychange"]) {
      expect(guard).toContain(`\"${event}\"`);
    }
  });
});
