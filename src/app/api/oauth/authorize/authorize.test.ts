/**
 * Which business the MCP consent screen pre-selects.
 *
 * The bug: it used to pre-select `businesses[0]` — the first row of a Map built
 * owned-first, unrelated to the workspace the user has open. With more than one
 * business, clicking Allow could mint an ADMIN token over the wrong tenant. And
 * because Settings -> API lists only the ACTIVE business's keys, the resulting
 * connection appeared nowhere: invisible, and so un-revokable from the UI. That
 * is how it was reported — "if already logged in it doesn't show the mcp
 * connection".
 *
 * The deciding input is the httpOnly `active_business_id` cookie, which a
 * browser test cannot set, so the decision lives in a pure function and the
 * three branches are pinned here.
 */
import { describe, it, expect } from "vitest";
import { chooseDefaultBusiness } from "@/lib/oauth/authorize-policy";

const A = { id: "aaaa-1111" };
const B = { id: "bbbb-2222" };

describe("chooseDefaultBusiness", () => {
  it("picks the business the user currently has open, not the first listed", () => {
    // The regression case: B is active but A sorts first.
    expect(chooseDefaultBusiness([A, B], B.id)).toBe(B.id);
  });

  it("still picks it when the active one happens to be first", () => {
    expect(chooseDefaultBusiness([A, B], A.id)).toBe(A.id);
  });

  it("selects nothing when there are several and the active one is unknown", () => {
    // Guessing here would grant admin access to the wrong business's
    // customers, invoices and email. An extra click is the cheaper side.
    expect(chooseDefaultBusiness([A, B], "")).toBe("");
  });

  it("selects nothing when the cookie names a business the user cannot access", () => {
    // Stale or tampered cookie — never silently fall back to "first".
    expect(chooseDefaultBusiness([A, B], "cccc-3333")).toBe("");
  });

  it("auto-selects when there is only one business — nothing to get wrong", () => {
    expect(chooseDefaultBusiness([A], "")).toBe(A.id);
    expect(chooseDefaultBusiness([A], "cccc-3333")).toBe(A.id);
  });

  it("returns empty for an empty list rather than throwing", () => {
    expect(chooseDefaultBusiness([], "")).toBe("");
  });
});
