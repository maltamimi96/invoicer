import { describe, expect, it } from "vitest";
import { APP_REACHABILITY_MARKER } from "@/lib/app-reachability";
import { GET } from "./route";

describe("app reachability endpoint", () => {
  it("returns only the exact marker without caching", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-type")).toContain("text/plain");
    await expect(response.text()).resolves.toBe(APP_REACHABILITY_MARKER);
  });
});
