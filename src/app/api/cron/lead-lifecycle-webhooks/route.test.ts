import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { processWave, adminClient } = vi.hoisted(() => ({
  processWave: vi.fn(),
  adminClient: { rpc: vi.fn() },
}));

vi.mock("@/lib/lifecycle/lead-webhook-effects", () => ({
  processLeadWebhookDeliveryWave: processWave,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminClient,
}));

function request(secret?: string) {
  return new NextRequest("http://localhost/api/cron/lead-lifecycle-webhooks", {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });
}

describe("lead lifecycle webhook cron", () => {
  beforeEach(() => {
    vi.resetModules();
    processWave.mockReset();
    delete process.env.CRON_SECRET;
    delete process.env.LEAD_WEBHOOK_WORKER_ENABLED;
  });
  afterEach(() => vi.restoreAllMocks());

  it("fails closed before worker access when cron auth is absent or wrong", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    expect((await GET(request())).status).toBe(500);
    process.env.CRON_SECRET = "secret";
    expect((await GET(request("wrong"))).status).toBe(401);
    expect(processWave).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });

  it("is disabled by default after successful authentication", async () => {
    process.env.CRON_SECRET = "secret";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const response = await GET(request("secret"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "Lead webhook worker is disabled" });
    expect(processWave).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("worker is disabled"));
  });

  it("runs one authenticated five-way wave only when explicitly enabled", async () => {
    process.env.CRON_SECRET = "secret";
    process.env.LEAD_WEBHOOK_WORKER_ENABLED = "true";
    processWave.mockResolvedValue({ claimed: 2, delivered: 1, retried: 1, deadLettered: 0, canceled: 0 });
    const { GET } = await import("./route");
    const response = await GET(request("secret"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true, claimed: 2, delivered: 1, retried: 1, deadLettered: 0, canceled: 0,
    });
    expect(processWave).toHaveBeenCalledTimes(1);
    expect(processWave).toHaveBeenCalledWith(adminClient, expect.stringMatching(/^lead-webhook:/));
  });

  it("returns a generic error and does not log thrown details", async () => {
    process.env.CRON_SECRET = "secret";
    process.env.LEAD_WEBHOOK_WORKER_ENABLED = "true";
    processWave.mockRejectedValue(new Error("raw destination secret"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const response = await GET(request("secret"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, error: "Lead webhook worker failed" });
    expect(log).toHaveBeenCalledWith("[cron.lead-lifecycle-webhooks] worker run failed");
    expect(JSON.stringify(log.mock.calls)).not.toContain("raw destination secret");
  });
});

