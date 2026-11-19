import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { updateSession } from "./middleware";

describe("public PWA assets", () => {
  it.each([
    ["/sw.js", "application/javascript", "no-store"],
    ["/offline.html", "text/html", "no-store"],
    ["/manifest.json", "application/manifest+json", null],
  ])("serves %s before auth with the expected response policy", async (path, mime, cache) => {
    const response = await updateSession(new NextRequest(`https://example.test${path}`));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain(mime);
    if (cache) expect(response.headers.get("cache-control")).toContain(cache);
  });

  it("lets the credential-free reachability route through without auth", async () => {
    const response = await updateSession(new NextRequest("https://example.test/app-reachability"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
