import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateApiKey: vi.fn(),
  requireScope: vi.fn(),
  createAdminClient: vi.fn(),
  dispatchWebhook: vi.fn(),
  emitAutomationEvent: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({
  authenticateApiKey: mocks.authenticateApiKey,
  requireScope: mocks.requireScope,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhook: mocks.dispatchWebhook }));
vi.mock("@/lib/automations/emit", () => ({ emitAutomationEvent: mocks.emitAutomationEvent }));

import { POST } from "./route";

type DbOptions = {
  rpcData?: unknown;
  rpcError?: unknown;
  patchData?: unknown;
  patchError?: unknown;
  patchThrows?: boolean;
  events?: string[];
};

function fakeDb(options: DbOptions = {}) {
  const predicates: Array<[string, unknown]> = [];
  const singleRpc = vi.fn().mockResolvedValue({
    data: "rpcData" in options ? options.rpcData : {
      id: "lead-1", business_id: "biz-a", name: "Sam", notes: "private note", source_refs: ["private-ref"],
    },
    error: options.rpcError ?? null,
  });
  const rpc = vi.fn(() => ({ single: singleRpc }));
  const patchChain: Record<string, unknown> = {};
  Object.assign(patchChain, {
    eq: vi.fn((field: string, value: unknown) => { predicates.push([field, value]); return patchChain; }),
    select: vi.fn(() => patchChain),
    single: vi.fn(async () => {
      options.events?.push("patch-complete");
      if (options.patchThrows) throw new Error("private database detail");
      return {
        data: "patchData" in options ? options.patchData : { id: "lead-1", business_id: "biz-a" },
        error: options.patchError ?? null,
      };
    }),
  });
  const update = vi.fn(() => patchChain);
  const from = vi.fn(() => ({ update }));
  return { db: { rpc, from }, rpc, from, update, predicates };
}

function requestJson(value: unknown, events?: string[]) {
  return {
    json: vi.fn(async () => { events?.push("body"); return value; }),
  } as never;
}

describe("POST /api/v1/leads Slice 0 boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateApiKey.mockResolvedValue({ businessId: "biz-a", userId: "user-a", scopes: ["leads:write"] });
    mocks.requireScope.mockReturnValue(true);
    mocks.emitAutomationEvent.mockResolvedValue({ queued: 1 });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([
    [null, 401, "Unauthorized"],
    [{ businessId: "biz-a", userId: "user-a", scopes: [] }, 403, "Forbidden: missing leads:write scope"],
  ])("returns auth/scope denial before reading the body %#", async (auth, status, message) => {
    mocks.authenticateApiKey.mockResolvedValue(auth);
    if (auth) mocks.requireScope.mockReturnValue(false);
    const request = requestJson({ name: "Sam" }) as unknown as { json: ReturnType<typeof vi.fn> };
    const response = await POST(request as never);
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: message });
    expect(request.json).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("returns deterministic 400 for invalid JSON after auth and scope", async () => {
    const request = { json: vi.fn().mockRejectedValue(new SyntaxError("private body")) } as never;
    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid JSON" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("authenticates and checks scope before reading the body", async () => {
    const events: string[] = [];
    mocks.authenticateApiKey.mockImplementation(async () => { events.push("auth"); return { businessId: "biz-a", userId: "user-a", scopes: ["leads:write"] }; });
    mocks.requireScope.mockImplementation(() => { events.push("scope"); return true; });
    mocks.createAdminClient.mockReturnValue(fakeDb().db);

    const response = await POST(requestJson({ name: "Sam" }, events));
    expect(response.status).toBe(201);
    expect(events.slice(0, 3)).toEqual(["auth", "scope", "body"]);
  });

  it.each([
    [["not-an-object"], "Request body must be a JSON object"],
    [{ name: ["Sam"] }, "name must be a string"],
    [{ name: "Sam", phone: 42 }, "phone must be a string or null"],
  ])("returns deterministic 400 and makes no storage/effect calls for invalid input %#", async (body, message) => {
    const response = await POST(requestJson(body));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: message });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.dispatchWebhook).not.toHaveBeenCalled();
    expect(mocks.emitAutomationEvent).not.toHaveBeenCalled();
  });

  it.each([
    [null, { message: "rpc failed" }],
    [null, null],
    [{ id: "lead-1", business_id: "biz-b" }, null],
  ])("surfaces RPC/null/mismatched results before patch or effects %#", async (rpcData, rpcError) => {
    const fake = fakeDb({ rpcData, rpcError });
    mocks.createAdminClient.mockReturnValue(fake.db);
    const response = await POST(requestJson({ name: "Sam", utm_source: "google" }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "Failed to create lead" });
    expect(fake.from).not.toHaveBeenCalled();
    expect(mocks.dispatchWebhook).not.toHaveBeenCalled();
    expect(mocks.emitAutomationEvent).not.toHaveBeenCalled();
  });

  it("tenant-scopes and verifies the UTM patch before compatible success effects", async () => {
    const events: string[] = [];
    const fake = fakeDb({ events });
    mocks.createAdminClient.mockReturnValue(fake.db);
    mocks.dispatchWebhook.mockImplementation(() => { events.push("webhook"); });
    mocks.emitAutomationEvent.mockImplementation(async () => { events.push("automation"); return { queued: 1 }; });

    const response = await POST(requestJson({ name: "Sam", source: "hipages", utm_medium: "paid" }));
    expect(fake.update).toHaveBeenCalledWith({ utm_source: "hipages", utm_medium: "paid" });
    expect(fake.predicates).toEqual([["id", "lead-1"], ["business_id", "biz-a"]]);
    expect(events).toEqual(["patch-complete", "webhook", "automation"]);
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      lead: { id: "lead-1", business_id: "biz-a" },
    });
  });

  it.each([
    [null, { message: "patch failed" }],
    [[{ id: "lead-1", business_id: "biz-a" }, { id: "lead-1", business_id: "biz-a" }], null],
    [{ id: "lead-1", business_id: "biz-b" }, null],
    [{ id: "other", business_id: "biz-a" }, null],
  ])("stops before effects when the attribution patch is not exactly the tenant row %#", async (patchData, patchError) => {
    const fake = fakeDb({ patchData, patchError });
    mocks.createAdminClient.mockReturnValue(fake.db);
    const response = await POST(requestJson({ name: "Sam", utm_campaign: "spring" }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Lead may already have been saved, but attribution failed. Retrying may reuse or create a lead.",
    });
    expect(mocks.dispatchWebhook).not.toHaveBeenCalled();
    expect(mocks.emitAutomationEvent).not.toHaveBeenCalled();
  });

  it("rejects a wrong-business RPC row even when no attribution was requested", async () => {
    const fake = fakeDb({ rpcData: { id: "lead-1", business_id: "biz-b" } });
    mocks.createAdminClient.mockReturnValue(fake.db);
    const response = await POST(requestJson({ name: "Sam" }));
    expect(response.status).toBe(500);
    expect(fake.from).not.toHaveBeenCalled();
    expect(mocks.dispatchWebhook).not.toHaveBeenCalled();
    expect(mocks.emitAutomationEvent).not.toHaveBeenCalled();
  });

  it("surfaces a thrown attribution query safely before effects", async () => {
    const fake = fakeDb({ patchThrows: true });
    mocks.createAdminClient.mockReturnValue(fake.db);
    const response = await POST(requestJson({ name: "Sam", utm_source: "google" }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Lead may already have been saved, but attribution failed. Retrying may reuse or create a lead.",
    });
    expect(mocks.dispatchWebhook).not.toHaveBeenCalled();
    expect(mocks.emitAutomationEvent).not.toHaveBeenCalled();
  });
});
