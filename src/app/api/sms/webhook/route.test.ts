import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

import { POST } from "./route";

const request = (body: string) => new NextRequest("http://localhost/api/sms/webhook", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body,
});

describe("unsigned inbound SMS route freeze", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns an explicit malformed quarantine without creating a client or write", async () => {
    const response = await POST(request(""));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      accepted: false,
      quarantined: true,
      reason: "malformed_request",
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it.each([
    ["unknown provider-shaped payload", "provider=unknown&from=%2B61400000000&message=hello"],
    ["ambiguous provider-shaped payload", "provider=twilio&provider=touchsms&Body=hello"],
    ["ambiguous destination-shaped payload", "To=%2B61111111111&To=%2B61222222222&Body=hello"],
  ])("keeps %s unavailable and write-free", async (_label, body) => {
    const response = await POST(request(body));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      accepted: false,
      quarantined: true,
      reason: "no_authenticated_adapter",
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
