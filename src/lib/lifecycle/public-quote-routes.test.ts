import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { POST as acceptQuote } from "@/app/api/portal/[token]/quote/[id]/accept/route";
import { POST as acceptQuoteWithDeposit } from "@/app/api/portal/[token]/quote/[id]/accept-with-deposit/route";

describe("public quote acceptance safety", () => {
  it.each([
    ["accept", acceptQuote],
    ["accept with deposit", acceptQuoteWithDeposit],
  ])("fails closed for %s when no quote-scoped capability is presented", async (_name, handler) => {
    const request = new NextRequest("https://example.test/api/portal/account/quote/quote-1/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const response = await handler(request, {
      params: Promise.resolve({ token: "account", id: "quote-1" }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringMatching(/invalid or incomplete/i) });
  });
});
