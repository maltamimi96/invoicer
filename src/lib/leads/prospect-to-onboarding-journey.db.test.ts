/**
 * DB-BACKED companion to `prospect-to-onboarding-journey.test.ts`.
 *
 * That file documents one gap it cannot close: `convertProspectToLead` calls
 * the `upsert_lead` Postgres RPC, which a hand-rolled fake `.from()` has no
 * way to drive (it has no `.rpc()`, and reimplementing the SQL function in
 * JS would just be testing a re-guess of it). This file closes that gap by
 * running the same owner-reported journey against a REAL local Postgres
 * (migrated, RLS-enabled) through a real `@supabase/supabase-js` client:
 *
 *   1. A throwaway auth user + business is created (service-role, cleaned up
 *      in `afterAll` — this DB persists between runs, unlike the fake).
 *   2. A prospect with NO email is converted to a lead via the REAL
 *      `upsert_lead` RPC (through the real `convertProspectToLead` server
 *      action, with only its session plumbing — createClient/getUser/
 *      getActiveBizId/cookies/revalidatePath — mocked to point at a real,
 *      signed-in Supabase client). This is the previously-untestable hop.
 *   3. `ensureContactForLead` mints the linked `customers` row — asserted to
 *      have NO email. The trap: the contact is now permanently disconnected
 *      from later edits to the lead unless something re-syncs it.
 *   4. The lead is edited directly (RLS-scoped update, standing in for the
 *      owner's edit) to add an email — deliberately NOT through `updateLead`,
 *      so this test isolates `ensureContactForLead`'s own backfill (the
 *      "belt-and-braces" second line of defence) rather than re-testing
 *      `updateLead`'s `backfillCustomerFromLead` call, which the sibling
 *      fake-based file already covers with real session-plumbing mocks.
 *   5. `sendOnboardingFormToLead` is called — must now succeed and send to
 *      the newly-added address. `sendEmail` is stubbed at the module
 *      boundary (see EMAIL note below); the recipient it was called with is
 *      asserted.
 *   6. The `customers` row is re-read FROM THE DATABASE and asserted to
 *      carry the email — the thing every sender actually reads.
 *
 * Also covered, since a real Postgres is available:
 *   - `upsert_lead` dedupe: same phone + same business, two calls -> one
 *     lead (not two), `identity_key` set, `source_refs` merged as an array
 *     with two entries.
 *   - Quoting the same lead twice does not fork it into two `customers` rows.
 *   - An email a human set on the CONTACT is never overwritten by a staler
 *     one on the LEAD (the one-directional, gap-fill-only guarantee of
 *     `backfillContactFromLead`).
 *
 * EMAIL — NOT COVERED BY THIS TEST
 * ---------------------------------
 * `src/lib/email.ts` sends via Resend over HTTPS, not SMTP. The local
 * Supabase stack's Inbucket catcher only intercepts Supabase Auth mail
 * (confirmations, magic links) sent over SMTP by GoTrue — it has no bearing
 * on and cannot intercept Resend's HTTPS API calls. There is no local,
 * offline transport for this app's transactional email. `sendEmail` is
 * therefore `vi.mock`-ed at the module boundary; this test asserts it was
 * CALLED with the right recipient, not that any email was actually
 * delivered. No `RESEND_API_KEY` is set and no real send is attempted here
 * — doing so would risk emailing a real address. Actual Resend delivery is
 * unverified by this suite and needs either a Resend sandbox/test mode or a
 * manual check against a real (non-production) API key.
 *
 * SAFETY
 * ------
 * `booking-db.test.ts` (referenced as the idiom to copy) currently has no
 * `PRODUCTION_PROJECT_REF`/`assertSafeTarget` guard in this checkout — it
 * only checks that Supabase env vars are *present*, not that they point
 * somewhere safe. Rather than silently rely on that, this file adds its own
 * explicit guard: `assertSafeTarget` parses the resolved Supabase URL and
 * hard-fails unless the hostname is 127.0.0.1, localhost or ::1. The whole
 * file is additionally gated behind `RUN_DB_TESTS=1` so a plain
 * `npx vitest run` never constructs a Supabase client or opens a socket.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === "1";

// ─── Safety guard — copy/adapt this idiom, do not weaken it ────────────────
const SUPABASE_URL = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
// Credentials come from the environment ONLY. They were previously inlined as
// fallback defaults — keys from a local `supabase start`, but still
// secret-shaped material in version control, and GitHub push protection was
// right to block it. A hardcoded fallback is also the wrong behaviour: running
// with no env should fail loudly, not quietly reach for someone else's stack.
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** Hard-fail unless the target is unambiguously local. No exceptions. */
function assertSafeTarget(url: string) {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`[db-safety] Could not parse Supabase URL "${url}" — refusing to run.`);
  }
  const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `[db-safety] Refusing to run DB-backed tests against "${url}" (host "${host}"). ` +
      `This suite may ONLY target 127.0.0.1 / localhost. If you meant to test locally, ` +
      `check SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL.`
    );
  }
}

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
  buildBusinessFrom: vi.fn(() => "Kirei <onboarding@kireihq.com>"),
}));
vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://app.kirei.test" }));
vi.mock("@/lib/onboarding/crypto", () => ({ secureFieldsAvailable: () => true }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// `convertProspectToLead` builds its own session client via
// `@/lib/supabase/server`'s `createClient()` and resolves the caller via
// `@/lib/auth`'s `getUser()` and `@/lib/active-business`'s `getActiveBizId()`.
// These three are mocked to point at the REAL, signed-in Supabase client and
// the REAL business id created in `beforeAll` — session/cookie plumbing only.
// `convertProspectToLead`'s own body (including the `upsert_lead` RPC call)
// runs completely unmodified against real Postgres.
const sessionSlot: { sb: SupabaseClient | null; userId: string; businessId: string } = {
  sb: null, userId: "", businessId: "",
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => sessionSlot.sb }));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: sessionSlot.userId }) }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: async () => sessionSlot.businessId }));

describe.skipIf(!RUN_DB_TESTS)("prospect -> lead -> onboarding, against real Postgres (RUN_DB_TESTS=1)", () => {
  let admin: SupabaseClient;
  let userClient: SupabaseClient;
  let userId: string;
  let userEmail: string;
  let businessId: string;
  const cleanupBusinessIds: string[] = [];
  const cleanupUserIds: string[] = [];

  beforeAll(async () => {
    assertSafeTarget(SUPABASE_URL);
    // No silent fallback: without credentials this must stop, not half-run.
    if (!SERVICE_KEY || !ANON_KEY) {
      throw new Error(
        "RUN_DB_TESTS=1 but SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY are unset. " +
        "Start the local stack and export the keys it prints.",
      );
    }

    admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1. Throwaway auth user.
    userEmail = `qa-journey-${randomUUID()}@example.test`;
    const password = `Qa!${randomUUID()}`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: userEmail, password, email_confirm: true,
    });
    if (createErr || !created?.user) throw new Error(`could not create throwaway auth user: ${createErr?.message}`);
    userId = created.user.id;
    cleanupUserIds.push(userId);

    // Throwaway business, owned by that user.
    const { data: biz, error: bizErr } = await admin.from("businesses").insert({
      user_id: userId, name: "VITEST_TMP Roofing Co",
    }).select("id").single();
    if (bizErr || !biz) throw new Error(`could not create throwaway business: ${bizErr?.message}`);
    businessId = biz.id;
    cleanupBusinessIds.push(businessId);

    // Sign in as that user with the publishable/anon key so every call below
    // runs through RLS exactly as the real app would, not as service role.
    userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: signInErr } = await userClient.auth.signInWithPassword({ email: userEmail, password });
    if (signInErr) throw new Error(`could not sign in throwaway user: ${signInErr.message}`);

    sessionSlot.sb = userClient;
    sessionSlot.userId = userId;
    sessionSlot.businessId = businessId;
  });

  afterAll(async () => {
    // Business cascades to leads/customers/onboarding_* rows created under it
    // (all FKs above are ON DELETE CASCADE). Delete business rows, then the
    // auth users, with the admin (service-role) client so RLS never blocks
    // cleanup.
    for (const id of cleanupBusinessIds) {
      await admin.from("businesses").delete().eq("id", id);
    }
    for (const id of cleanupUserIds) {
      await admin.auth.admin.deleteUser(id);
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prospect with no email -> lead plus hidden account shell -> lead edited -> qualification form send succeeds", async () => {
    const { convertProspectToLead } = await import("@/lib/actions/prospects");
    const { ensureContactForLead } = await import("@/lib/leads/promote");
    const { sendPublicFormTo } = await import("@/lib/forms/invite");
    const { sendEmail } = await import("@/lib/email");

    // Step 1: a prospect sourced with NO email (the normal case — Google
    // Places returns no address for most listings), inserted as the owner
    // would via the Prospects UI.
    const { data: prospect, error: prospectErr } = await userClient.from("prospects").insert({
      business_id: businessId, user_id: userId, name: "Roof job", email: null, phone: "+61 400 111 222",
      status: "new",
    }).select("id").single();
    if (prospectErr || !prospect) throw new Error(`prospect insert failed: ${prospectErr?.message}`);

    // Step 2: THE PREVIOUSLY-UNTESTABLE HOP. Real atomic promotion RPC and
    // real Postgres. Approved lifecycle promotion also creates and links the
    // operational account shell; it does not expose that shell as a Customer.
    const { lead_id: leadId } = await convertProspectToLead(prospect.id);
    expect(leadId).toBeTruthy();

    const { data: leadRow } = await userClient.from("leads").select("*").eq("id", leadId!).single();
    expect(leadRow.email).toBeNull();
    expect(leadRow.customer_id).toBeTruthy();
    expect(leadRow.source).toBe("prospect");
    expect(leadRow.identity_key).toBe(`phone:${"61400111222"}`); // digits only, phone-derived key

    // A lead-safe qualification form to send it. Unclassified and customer
    // onboarding forms deliberately fail closed before payment.
    const formSlug = `intake-${randomUUID()}`;
    const { data: form, error: formErr } = await userClient.from("public_forms").insert({
      business_id: businessId, name: "Intake", slug: formSlug, status: "draft",
      schema: [{ id: "f1", type: "text", label: "Notes" }],
    }).select("id").single();
    if (formErr || !form) throw new Error(`form insert failed: ${formErr?.message}`);
    const { error: classifyError } = await userClient.rpc("classify_form_purpose", {
      p_business_id: businessId, p_form_kind: "public", p_form_id: form.id,
      p_purpose: "qualification", p_actor_id: userId,
    });
    if (classifyError) throw new Error(`form classification failed: ${classifyError.message}`);
    const { error: activationError } = await userClient.from("public_forms")
      .update({ status: "published" }).eq("id", form.id).eq("business_id", businessId);
    if (activationError) throw new Error(`form activation failed: ${activationError.message}`);

    // Step 3: THE TRAP. Preparing the same lead must reuse the shell minted at
    // promotion rather than forking a second account — it still has no email.
    const minted = await ensureContactForLead(userClient, businessId, leadId!);
    expect(minted.created).toBe(false);
    expect(minted.customerId).toBe(leadRow.customer_id);
    const { data: mintedContact } = await userClient.from("customers").select("email").eq("id", minted.customerId).single();
    expect(mintedContact!.email).toBeNull();

    // Step 4: the owner edits the LEAD to add an email. Deliberately a direct
    // RLS-scoped update rather than the `updateLead` server action, so this
    // test isolates ensureContactForLead's own backfill (the second line of
    // defence) rather than re-covering `updateLead`'s own backfill call,
    // which the sibling fake-based journey test already exercises with real
    // session-plumbing mocks.
    const { error: leadUpdateErr } = await userClient.from("leads").update({ email: "roofer@example.com" }).eq("id", leadId!);
    expect(leadUpdateErr).toBeNull();

    // Confirm the contact is STILL email-less at this point — nothing syncs
    // it automatically on a plain update.
    const { data: stillNoEmail } = await userClient.from("customers").select("email").eq("id", minted.customerId).single();
    expect(stillNoEmail!.email).toBeNull();

    // Step 5: resolve the lead account again so its missing identity fields
    // are backfilled, then send the lead-safe qualification form.
    await ensureContactForLead(userClient, businessId, leadId!);
    const res = await sendPublicFormTo(
      userClient, businessId, form.id, { kind: "lead", id: leadId! }, { createdBy: userId },
    );

    if (!res.ok) throw new Error(`unreachable — qualification send failed: ${(res as { error: string }).error}`);
    expect(res.ok).toBe(true);
    expect(res.url).toContain(`/f/${formSlug}`);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((sendEmail as any).mock.calls[0][0].to).toBe("roofer@example.com");

    // Step 6: the thing every sender actually reads — re-fetched from the
    // database, not from in-memory state.
    const { data: contactAfter } = await userClient.from("customers").select("email").eq("id", minted.customerId).single();
    expect(contactAfter!.email).toBe("roofer@example.com");

    const { data: invite } = await userClient.from("public_form_invites")
      .select("id, customer_id, lead_id").eq("form_id", form.id).eq("business_id", businessId).single();
    expect(invite!.lead_id).toBe(leadId);
    expect(invite!.customer_id).toBeNull();
  });

  it("upsert_lead dedupe: same phone + same business, twice, is one lead not two — identity_key set, source_refs merged", async () => {
    const phone = "+61 400 333 444";
    const { data: first, error: e1 } = await userClient.rpc("upsert_lead", {
      p_business_id: businessId, p_user_id: userId, p_name: "Dedup Test A",
      p_phone: phone, p_source: "manual", p_source_ref: "call-1",
    }).single();
    if (e1) throw new Error(`first upsert_lead failed: ${e1.message}`);

    const { data: second, error: e2 } = await userClient.rpc("upsert_lead", {
      p_business_id: businessId, p_user_id: userId, p_name: "Dedup Test A (again)",
      p_phone: phone, p_source: "manual", p_source_ref: "call-2",
    }).single();
    if (e2) throw new Error(`second upsert_lead failed: ${e2.message}`);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = first as any, s = second as any;
    expect(s.id).toBe(f.id); // UPDATE, not a second row
    expect(f.identity_key).toBe(`phone:${"61400333444"}`);

    const { data: matches } = await userClient.from("leads")
      .select("id").eq("business_id", businessId).eq("identity_key", f.identity_key);
    expect(matches).toHaveLength(1); // still exactly one lead

    const { data: after } = await userClient.from("leads").select("source_refs, sources").eq("id", f.id).single();
    expect(Array.isArray(after!.source_refs)).toBe(true);
    expect(after!.source_refs).toHaveLength(2);
    expect(after!.sources).toEqual(["manual"]); // same source both times, deduped in the array too
  });

  it("quoting the same lead twice does not fork the contact into two customers rows", async () => {
    const { data: lead, error: leadErr } = await userClient.from("leads").insert({
      business_id: businessId, user_id: userId, name: "No-fork Test", email: null, phone: "+61 400 555 666",
      status: "new", source: "manual",
    }).select("id").single();
    if (leadErr || !lead) throw new Error(`lead insert failed: ${leadErr?.message}`);

    const { ensureContactForLead } = await import("@/lib/leads/promote");
    const first = await ensureContactForLead(userClient, businessId, lead.id);
    const second = await ensureContactForLead(userClient, businessId, lead.id);

    expect(second.customerId).toBe(first.customerId);
    expect(second.created).toBe(false);

    const { data: contacts } = await userClient.from("customers").select("id").eq("id", first.customerId);
    expect(contacts).toHaveLength(1);
  });

  it("updateLead (the REAL server action, not the fake) backfills the linked customer's email — closes the coverage gap the fake-based journey test left open", async () => {
    // The sibling journey test above (step 4) deliberately used a direct
    // RLS-scoped update to isolate ensureContactForLead's own backfill,
    // explicitly leaving updateLead's own backfillCustomerFromLead call
    // covered only by the fake-based `.test.ts` file. This drives the REAL,
    // unmodified updateLead from src/lib/actions/leads.ts — the one that
    // actually fires when the owner edits a lead in the UI — against real
    // Postgres, mocking only its session plumbing (createClient / getUser /
    // getActiveBizId — all already mocked at module level above to point at
    // this suite's real, signed-in Supabase client and business).
    const { data: lead, error: leadErr } = await userClient.from("leads").insert({
      business_id: businessId, user_id: userId, name: "updateLead Coverage Test",
      email: null, status: "new", source: "manual",
    }).select("id").single();
    if (leadErr || !lead) throw new Error(`lead insert failed: ${leadErr?.message}`);

    const { data: resolved, error: custErr } = await userClient.rpc("ensure_account_for_lead", {
      p_business_id: businessId, p_lead_id: lead.id, p_actor_id: userId,
    }).single();
    const resolvedRow = resolved as { customer_id?: string } | null;
    if (custErr || !resolvedRow?.customer_id) throw new Error(`customer resolution failed: ${custErr?.message}`);
    const contact = { id: resolvedRow.customer_id };

    const { updateLead } = await import("@/lib/actions/leads");
    await updateLead(lead.id, { email: "roofer-updatelead@example.com" });

    // The lead itself carries the edit.
    const { data: leadAfter } = await userClient.from("leads").select("email").eq("id", lead.id).single();
    expect(leadAfter!.email).toBe("roofer-updatelead@example.com");

    // The assertion that matters: updateLead's own backfillCustomerFromLead
    // path reached the linked customers row IN THE DATABASE, not just in
    // some in-memory fake.
    const { data: contactAfter } = await userClient.from("customers").select("email").eq("id", contact.id).single();
    expect(contactAfter!.email).toBe("roofer-updatelead@example.com");
  });

  it("an email a human set on the CONTACT is never overwritten by a staler one on the LEAD", async () => {
    const { data: lead, error: leadErr } = await userClient.from("leads").insert({
      business_id: businessId, user_id: userId, name: "Stale Email Test", email: "stale@example.com",
      status: "new", source: "manual",
    }).select("id").single();
    if (leadErr || !lead) throw new Error(`lead insert failed: ${leadErr?.message}`);

    const { data: resolved, error: custErr } = await userClient.rpc("ensure_account_for_lead", {
      p_business_id: businessId, p_lead_id: lead.id, p_actor_id: userId,
    }).single();
    const resolvedRow = resolved as { customer_id?: string } | null;
    if (custErr || !resolvedRow?.customer_id) throw new Error(`customer resolution failed: ${custErr?.message}`);
    const contact = { id: resolvedRow.customer_id };
    await userClient.from("customers").update({ email: "accounts@example.com" }).eq("id", contact.id);

    const { ensureContactForLead } = await import("@/lib/leads/promote");
    await ensureContactForLead(userClient, businessId, lead.id);

    const { data: after } = await userClient.from("customers").select("email").eq("id", contact.id).single();
    expect(after!.email).toBe("accounts@example.com"); // never clobbered
  });
});
