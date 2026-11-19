import { describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import { markPrivateNoStore, privateRedirect, PRIVATE_NO_STORE } from "./private-response";

describe("protected response cache policy", () => {
  it("marks the actual response private and no-store", () => {
    const response = markPrivateNoStore(NextResponse.next());
    expect(response.headers.get("cache-control")).toBe(PRIVATE_NO_STORE);
  });

  it("preserves every refreshed cookie on protected redirects", () => {
    const source = NextResponse.next();
    source.cookies.set("session-a", "one", { httpOnly: true, sameSite: "lax", path: "/" });
    source.cookies.set("session-b", "two", { secure: true, path: "/" });

    const response = privateRedirect(new URL("https://example.test/dashboard"), 307, source);

    expect(response.status).toBe(307);
    expect(response.headers.get("cache-control")).toBe(PRIVATE_NO_STORE);
    expect(response.cookies.getAll().map(({ name }) => name)).toEqual(["session-a", "session-b"]);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });
});
