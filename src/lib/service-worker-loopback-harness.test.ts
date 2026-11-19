import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const server = readFileSync(resolve(process.cwd(), "scripts/sw-loopback-harness.mjs"), "utf8");
const page = readFileSync(resolve(process.cwd(), "test-harness/service-worker/index.html"), "utf8");
const client = readFileSync(resolve(process.cwd(), "test-harness/service-worker/harness.js"), "utf8");

describe("isolated service-worker browser harness", () => {
  it("serves the repository's real worker and fallback on a dedicated loopback port", () => {
    expect(server).toContain('const HOST = "127.0.0.1"');
    expect(server).toContain("const PORT = 4179");
    expect(server).toContain('join(repoRoot, "public", "sw.js")');
    expect(server).toContain('join(repoRoot, "public", "offline.html")');
    expect(server).not.toContain(":3000");
  });

  it("uses a file-backed client rather than an injected browser script", () => {
    expect(page).toContain('<script src="/harness.js" defer></script>');
    expect(page).not.toMatch(/<script>[\s\S]*<\/script>/);
    expect(client).toContain('navigator.serviceWorker.register("/sw.js"');
    expect(client).toContain('updateViaCache: "none"');
    expect(page).toContain('id="inspect-worker"');
    expect(page).toContain('id="cleanup-worker"');
    expect(client).toContain('name.startsWith("invoicer-")');
    expect(client).toContain("registration.unregister()");
  });
});
