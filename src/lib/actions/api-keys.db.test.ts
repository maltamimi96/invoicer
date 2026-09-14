/**
 * Revoking an API key across businesses, against real Postgres.
 *
 * THE BUG. An MCP/Claude connection mints an `inv_*` ADMIN key against
 * whichever business was chosen on the consent screen — not necessarily the
 * one open in the app. Settings -> API listed only the ACTIVE business's keys,
 * so such a key was rendered nowhere: an admin credential you cannot see is one
 * you cannot revoke. That is how it was reported: "if already logged in it
 * doesn't show the mcp connection".
 *
 * Surfacing those keys is only half a fix. `revokeApiKey` filtered its UPDATE
 * by the ACTIVE business id, so revoking a key belonging to another business
 * matched zero rows, returned no error, and reported success while the
 * credential stayed live — the worst possible outcome, since the operator
 * believes they have cut off access.
 *
 * These run against the local stack only (RUN_DB_TESTS=1) and refuse any
 * non-local target.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createClient as createSbClient } from "@supabase/supabase-js";

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === "1";
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

/** This suite writes rows. It may only ever talk to a local stack. */
function assertSafeTarget(url: string): void {
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error(
      `REFUSING TO RUN: ${url} is not a local Supabase stack. These tests create ` +
      `and revoke API keys. Start the local stack and point the env at it.`,
    );
  }
}

if (RUN_DB_TESTS) {
  assertSafeTarget(URL_);
  if (!SERVICE) {
    throw new Error(
      "RUN_DB_TESTS=1 but SUPABASE_SERVICE_ROLE_KEY is unset. Start the local stack and use npm run test:db.",
    );
  }
}

const sessionSlot = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: null as any,
  userId: "",
  businessId: "", // the ACTIVE business — deliberately NOT the key's business
};

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => sessionSlot.sb }));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: sessionSlot.userId }) }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: async () => sessionSlot.businessId }));

describe.skipIf(!RUN_DB_TESTS)("revokeApiKey across businesses (RUN_DB_TESTS=1)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  let userId = "";
  let activeBiz = "";
  let otherBiz = "";
  let strangerBiz = "";
  let strangerUserId = "";
  const email = `apikeys-${Date.now()}@local.test`;

  beforeAll(async () => {
    assertSafeTarget(URL_);
    admin = createSbClient(URL_, SERVICE, { auth: { persistSession: false } });

    const { data: created, error } = await admin.auth.admin.createUser({
      email, password: "Passw0rd!local", email_confirm: true,
    });
    if (error) throw error;
    userId = created.user.id;

    const mk = async (name: string, owner: string) => {
      const { data, error: e } = await admin.from("businesses")
        .insert({ user_id: owner, name }).select("id").single();
      if (e) throw e;
      return data.id as string;
    };
    activeBiz = await mk("VITEST Active Co", userId);
    otherBiz = await mk("VITEST Other Co", userId);

    // A business this user has nothing to do with.
    const { data: stranger, error: strangerError } = await admin.auth.admin.createUser({
      email: `stranger-${Date.now()}@local.test`, password: "Passw0rd!local", email_confirm: true,
    });
    if (strangerError) throw strangerError;
    strangerUserId = stranger.user.id;
    strangerBiz = await mk("VITEST Stranger Co", strangerUserId);

    sessionSlot.sb = createSbClient(URL_, SERVICE, { auth: { persistSession: false } });
    sessionSlot.userId = userId;
    sessionSlot.businessId = activeBiz;
  });

  afterAll(async () => {
    if (!admin) return;
    for (const b of [activeBiz, otherBiz, strangerBiz]) {
      if (b) await admin.from("business_api_keys").delete().eq("business_id", b);
    }
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (strangerUserId) await admin.auth.admin.deleteUser(strangerUserId);
  });

  const mintKey = async (businessId: string, owner: string, label: string) => {
    const { data, error } = await admin.from("business_api_keys").insert({
      business_id: businessId, user_id: owner, label,
      key_prefix: Math.random().toString(16).slice(2, 10),
      // Unique per row — there is a unique index on the hash, which is correct:
      // two keys can never share one.
      key_hash: `${Date.now()}-${Math.random().toString(16).slice(2)}`.padEnd(64, "0"),
      scopes: ["admin"],
    }).select("id").single();
    if (error) throw error;
    return data.id as string;
  };

  const isLive = async (id: string) => {
    const { data } = await admin.from("business_api_keys")
      .select("revoked_at").eq("id", id).maybeSingle();
    return data?.revoked_at === null;
  };

  it("lists a connection belonging to another of the user's businesses", async () => {
    const { listApiKeysElsewhere } = await import("./api-keys");
    const id = await mintKey(otherBiz, userId, "Claude (claude.ai connector)");

    const groups = await listApiKeysElsewhere();
    const group = groups.find((g) => g.businessId === otherBiz);
    expect(group).toBeTruthy();
    expect(group!.businessName).toBe("VITEST Other Co");
    expect(group!.keys.map((k) => k.id)).toContain(id);

    // and never the active business's own keys — those are the list above it
    expect(groups.some((g) => g.businessId === activeBiz)).toBe(false);
  });

  it("revokes a key in a NON-active business — this silently no-opped before", async () => {
    const { revokeApiKey } = await import("./api-keys");
    const id = await mintKey(otherBiz, userId, "Claude (claude.ai connector)");
    expect(await isLive(id)).toBe(true);

    await revokeApiKey(id);

    expect(await isLive(id)).toBe(false); // actually dead, not merely "reported"
  });

  it("still revokes a key in the active business", async () => {
    const { revokeApiKey } = await import("./api-keys");
    const id = await mintKey(activeBiz, userId, "local key");
    await revokeApiKey(id);
    expect(await isLive(id)).toBe(false);
  });

  it("refuses a key in a business the caller has no rights to, and leaves it live", async () => {
    const { revokeApiKey } = await import("./api-keys");
    const id = await mintKey(strangerBiz, userId, "not yours");

    await expect(revokeApiKey(id)).rejects.toThrow(/Forbidden/);
    expect(await isLive(id)).toBe(true);
  });

  it("does not expose keys of a business where the user is only a VIEWER", async () => {
    // Membership is not management. API keys are admin credentials, so the
    // role must be checked per business — owning one business must not confer
    // sight of another's keys. Without this, mutation-testing showed a viewer
    // could both see and revoke them, and nothing failed.
    const { listApiKeysElsewhere, revokeApiKey } = await import("./api-keys");
    const { error: memErr } = await admin.from("business_members").insert({
      business_id: strangerBiz, user_id: userId, email, role: "viewer", status: "active",
    });
    if (memErr) throw memErr;
    const id = await mintKey(strangerBiz, userId, "viewer must not see this");

    const groups = await listApiKeysElsewhere();
    expect(groups.some((g) => g.businessId === strangerBiz)).toBe(false);

    await expect(revokeApiKey(id)).rejects.toThrow(/Forbidden/);
    expect(await isLive(id)).toBe(true);

    await admin.from("business_members")
      .delete().eq("business_id", strangerBiz).eq("user_id", userId);
  });

  it("rejects an unknown key id rather than reporting success", async () => {
    const { revokeApiKey } = await import("./api-keys");
    await expect(revokeApiKey("00000000-0000-0000-0000-000000000000"))
      .rejects.toThrow(/not found/i);
  });
});
