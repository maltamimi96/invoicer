/**
 * End-to-end journey test for the owner-reported bug, driven through the REAL
 * exported functions rather than isolated units:
 *
 *   "a prospect without an email made it a lead. I tried sending a form to
 *    them, it wouldn't recognise the new email, keeps saying no email"
 *
 * The journey, as the owner actually lives it:
 *
 *   1. A prospect is sourced with NO email (Google Places returns no
 *      addresses — this is the normal case, not an edge case).
 *   2. It is converted to a lead.
 *   3. The lead is quoted / a form is sent, which mints the linked
 *      `customers` row via `ensureContactForLead` — with NO email, because
 *      that's all the lead had at that instant.
 *   4. The owner edits the lead and adds an email (`updateLead`).
 *   5. They try to send an onboarding form
 *      (`sendOnboardingFormToLead` → `sendOnboardingFormFor`).
 *
 * Step 5 must now succeed. Before the fix (`ensureContactForLead` returning
 * early on `lead.customer_id` without ever looking again) it failed with
 * "no email" — because every sender reads `customers.email`, and nothing
 * ever copied the lead's newly-added email onto the already-minted contact.
 *
 * WHAT IS AND ISN'T "REAL" HERE, AND WHY
 * ---------------------------------------
 * `ensureContactForLead` and `sendOnboardingFormToLead`/`sendOnboardingFormFor`
 * (steps 3 and 5) are session-free — they take a Supabase-like client as a
 * parameter — so they run here completely unmodified, exercising the actual
 * production code, against the same hand-rolled fake `.from()` used in
 * `promote.test.ts`, `backfill-contact.test.ts` and `send-to-lead.test.ts`.
 *
 * `updateLead` (step 4) is a `"use server"` action that is NOT session-free:
 * it calls `createClient()`, `getUser()` and `getActiveBizId()` itself rather
 * than accepting a client. To call the real, unmodified `updateLead` we mock
 * only its module-level dependencies (`@/lib/supabase/server`,
 * `@/lib/auth`, `next/headers`, `next/cache`) so `createClient()` resolves to
 * the SAME fake `sb`/state used for steps 3 and 5. `updateLead`'s own body,
 * including its call into `backfillCustomerFromLead`, is untouched and runs
 * for real. This is still a mock of *plumbing* (session/cookies), not of the
 * business logic under test.
 *
 * Step 1-2 (prospect sourced with no email, converted to a lead) is NOT
 * exercised here. `convertProspectToLead` (src/lib/actions/prospects.ts)
 * calls `supabase.rpc("upsert_lead", {...})` — a Postgres stored procedure.
 * The fake harness models `.from()` table calls; it has no `.rpc()` and
 * reimplementing `upsert_lead`'s behaviour in the fake would mean testing a
 * local re-guess of a SQL function, not the real conversion — worthless by
 * the letter of the brief. That RPC can only be verified against a real
 * (migrated) database, which is out of bounds for this task (no DB access,
 * no `.env.local`, migrations untouched). So this test starts from the
 * state `convertProspectToLead` is documented to produce — a `leads` row
 * with the prospect's (absent) email carried across, `customer_id: null`,
 * `source: "prospect"` — and says so here rather than asserting anything
 * about the RPC itself. THIS IS A GAP: the prospect→lead conversion step is
 * unverified by this test suite. See the standalone note in the QA report.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
  buildBusinessFrom: vi.fn(() => "Kirei <onboarding@kireihq.com>"),
}));
vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://app.kirei.test" }));
vi.mock("@/lib/onboarding/crypto", () => ({ secureFieldsAvailable: () => true }));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); } }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "active_business_id" ? { value: "biz-1" } : undefined) }),
}));

// A single mutable slot the mocked createClient() reads from, so `updateLead`
// (which builds its own client internally) and the session-free functions we
// call directly all operate on the exact same fake state.
const sbSlot: { current: unknown } = { current: null };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => sbSlot.current }));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: "owner-1" }) }));

import { sendOnboardingFormToLead, sendOnboardingFormFor } from "@/lib/onboarding/send";
import { ensureContactForLead } from "@/lib/leads/promote";
import { sendEmail } from "@/lib/email";

type Row = Record<string, unknown>;
type State = Record<string, Record<string, Row>>;

/**
 * The same chained-filter-collector fake used across this codebase's
 * session-free tests (`promote.test.ts`, `backfill-contact.test.ts`,
 * `send-to-lead.test.ts`). Generic across every table this journey touches:
 * leads, customers, businesses, onboarding_forms, onboarding_requests,
 * customer_portal_tokens.
 */
function makeSb(state: State) {
  let nextId = 1;
  const rowsOf = (t: string) => Object.values(state[t] ?? {});
  const matches = (r: Row, f: Row) => Object.entries(f).every(([k, v]) =>
    k === "email" && typeof v === "string"
      ? String(r[k] ?? "").toLowerCase() === v.toLowerCase()
      : r[k] === v);

  const from = (table: string) => {
    const filters: Row = {};
    let selected = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = {
      select() { selected = true; return api; },
      eq(c: string, v: unknown) { filters[c] = v; return api; },
      ilike(c: string, v: unknown) { filters[c] = v; return api; },
      neq() { return api; },
      is() { return api; },
      or() { return api; },
      not() { return api; },
      in() { return api; },
      order() { return api; },
      limit() { return api; },
      maybeSingle() {
        return Promise.resolve({ data: rowsOf(table).find((r) => matches(r, filters)) ?? null, error: null });
      },
      single() {
        const hit = rowsOf(table).find((r) => matches(r, filters));
        return Promise.resolve({ data: hit ?? null, error: hit ? null : { message: `${table} not found` } });
      },
      insert(row: Row) {
        const id = `id-${nextId++}`;
        state[table] = state[table] ?? {};
        state[table][id] = { id, ...row };
        return { select: () => ({ single: () => Promise.resolve({ data: { id }, error: null }) }) };
      },
      update(patch: Row) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const upd: any = {
          eq(c: string, v: unknown) { filters[c] = v; return upd; },
          in() { return upd; },
          select() {
            const hits = rowsOf(table).filter((r) => matches(r, filters));
            hits.forEach((r) => Object.assign(r, patch));
            return Promise.resolve({ data: hits, error: null });
          },
          then(resolve: (v: unknown) => void) {
            rowsOf(table).filter((r) => matches(r, filters)).forEach((r) => Object.assign(r, patch));
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return upd;
      },
      then(resolve: (v: unknown) => void) {
        return Promise.resolve({ data: selected ? rowsOf(table).filter((r) => matches(r, filters)) : [], error: null }).then(resolve);
      },
    };
    return api;
  };
  const rpc = (name: string, args: Row) => ({
    single: async () => {
      if (name !== "ensure_account_for_lead") {
        return { data: null, error: { message: `unexpected RPC ${name}` } };
      }
      const lead = state.leads[String(args.p_lead_id)];
      if (!lead || lead.business_id !== args.p_business_id) {
        return { data: null, error: { message: "Lead not found" } };
      }
      if (lead.customer_id) {
        return { data: { customer_id: lead.customer_id, created: false }, error: null };
      }
      const id = `id-${nextId++}`;
      state.customers[id] = {
        id,
        business_id: args.p_business_id,
        user_id: lead.user_id,
        name: lead.name,
        email: lead.email ?? null,
        phone: lead.phone ?? null,
        address: lead.address ?? null,
        city: lead.suburb ?? null,
        lifecycle_stage: "lead",
      };
      lead.customer_id = id;
      return { data: { customer_id: id, created: true }, error: null };
    },
  });
  return { from, rpc };
}

const BIZ = "biz-1";
const FORM = "form-1";

function baseState(): State {
  return {
    onboarding_forms: {
      [FORM]: { id: FORM, business_id: BIZ, name: "Intake", status: "published", purpose: "qualification", schema: [{ id: "f1", type: "text" }] },
    },
    businesses: { [BIZ]: { id: BIZ, name: "Kirei Roofing", email: "hello@kireiroofing.example", user_id: "owner-1" } },
    onboarding_requests: {},
    customer_portal_tokens: {},
    leads: {},
    customers: {},
  };
}

/**
 * Step 1-2, as data: what `convertProspectToLead` is documented to produce
 * from a Google-Places-sourced, email-less prospect. NOT produced by the real
 * RPC — see the module-level note on why that call can't be driven here.
 */
function leadFromEmaillessProspect(id: string): Row {
  return {
    id, business_id: BIZ, user_id: "owner-1", name: "Roof job",
    email: null, phone: null, address: null, suburb: null,
    customer_id: null, source: "prospect", status: "new",
  };
}

beforeEach(() => { vi.clearAllMocks(); });

describe("prospect (no email) -> lead -> quoted -> email added -> onboarding form sent", () => {
  it("the exact reported bug: contact minted with no email, THEN email added to the lead, THEN sending must succeed", async () => {
    const state = baseState();
    state.leads.L1 = leadFromEmaillessProspect("L1");
    sbSlot.current = makeSb(state);

    // Step 3: quoted / form-preparing action mints the contact. No email yet
    // on either side — this is the trap: the contact is now permanently
    // disconnected from future edits to the lead unless something re-syncs it.
    const minted = await ensureContactForLead(sbSlot.current, BIZ, "L1");
    expect(minted.created).toBe(true);
    expect(state.customers[minted.customerId].email).toBeNull();
    expect(state.leads.L1.customer_id).toBe(minted.customerId);

    // Step 4: the owner edits the LEAD and adds an email. This is the real
    // `updateLead` from src/lib/actions/leads.ts, unmodified — only its
    // session plumbing (createClient/getUser/getActiveBizId/cookies) is
    // mocked, and mocked to point straight at the same fake state.
    const { updateLead } = await import("@/lib/actions/leads");
    await updateLead("L1", { email: "roofer@example.com" });

    // updateLead's own backfill must have reached the contact already.
    expect(state.customers[minted.customerId].email).toBe("roofer@example.com");
    // And the lead itself carries the edit.
    expect(state.leads.L1.email).toBe("roofer@example.com");

    // Step 5: send the onboarding form. Before the fix this returned
    // { ok: false, code: "no_email", error: '...use Copy link instead' } —
    // wrong on two counts: the contact DID have an email by now (via
    // updateLead's own backfill) and, even if it hadn't,
    // sendOnboardingFormToLead's own call into ensureContactForLead
    // backfills again as a second line of defence. This must now succeed.
    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.url).toContain("/portal/");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((sendEmail as any).mock.calls[0][0].to).toBe("roofer@example.com");
  });

  it("belt-and-braces: even if updateLead's own backfill somehow missed it, ensureContactForLead's backfill inside sendOnboardingFormToLead still closes the gap", async () => {
    const state = baseState();
    state.leads.L1 = leadFromEmaillessProspect("L1");
    state.leads.L1.customer_id = "C1";
    // Contact minted earlier with no email; lead now has one, but nothing has
    // synced them (simulating a write path that bypasses updateLead, e.g. a
    // future automation or a direct DB edit).
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Roof job", email: null, phone: null, address: null, city: null };
    state.leads.L1.email = "roofer@example.com";
    sbSlot.current = makeSb(state);

    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");

    expect(res.ok).toBe(true);
    expect(state.customers.C1.email).toBe("roofer@example.com");
  });

  it("reverse order: email present on the lead BEFORE the contact is minted must still work (must not regress the normal path)", async () => {
    const state = baseState();
    state.leads.L1 = { ...leadFromEmaillessProspect("L1"), email: "roofer@example.com" };
    sbSlot.current = makeSb(state);

    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const customerId = state.leads.L1.customer_id as string;
    expect(customerId).toBeTruthy();
    expect(state.customers[customerId].email).toBe("roofer@example.com");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("a lead with no email ANYWHERE fails with the new lead-appropriate message, not the old customer/Copy-link text", async () => {
    const state = baseState();
    state.leads.L1 = leadFromEmaillessProspect("L1");
    sbSlot.current = makeSb(state);

    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.code).toBe("no_email");
    expect(res.error).toContain("This lead has no email address anywhere");
    expect(res.error).toContain("Edit contact");
    // The screen this shows on has neither a "customer" label nor a
    // "Copy link" button — that text pointed at a button that does not exist
    // on the lead screen.
    expect(res.error).not.toContain("customer");
    expect(res.error).not.toContain("Copy link");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("deliberate correction: an email a human set on the CONTACT is never overwritten by a staler one on the lead", async () => {
    const state = baseState();
    state.leads.L1 = leadFromEmaillessProspect("L1");
    state.leads.L1.customer_id = "C1";
    state.leads.L1.email = "stale@example.com";
    // A human corrected the contact directly (e.g. from the customer screen).
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Roof job", email: "accounts@example.com", phone: null, address: null, city: null };
    sbSlot.current = makeSb(state);

    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");

    expect(res.ok).toBe(true);
    // Never clobbered by the gap-fill-only backfill.
    expect(state.customers.C1.email).toBe("accounts@example.com");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((sendEmail as any).mock.calls[0][0].to).toBe("accounts@example.com");
  });

  it("the lead-customer link is not forked: quoting the same lead twice does not create two contacts", async () => {
    const state = baseState();
    state.leads.L1 = leadFromEmaillessProspect("L1");
    sbSlot.current = makeSb(state);

    const first = await ensureContactForLead(sbSlot.current, BIZ, "L1");
    state.leads.L1.email = "roofer@example.com";
    const second = await ensureContactForLead(sbSlot.current, BIZ, "L1");

    expect(second.customerId).toBe(first.customerId);
    expect(Object.keys(state.customers)).toHaveLength(1);

    // A third touch — the actual send — must still resolve to the one contact.
    const res = await sendOnboardingFormToLead(sbSlot.current, BIZ, FORM, "L1");
    expect(res.ok).toBe(true);
    expect(Object.keys(state.customers)).toHaveLength(1);
  });

  it("sanity: sendOnboardingFormFor itself still refuses a customer with literally no email (generic sender, unchanged behaviour)", async () => {
    const state = baseState();
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Direct customer", email: null };
    sbSlot.current = makeSb(state);

    const res = await sendOnboardingFormFor(sbSlot.current, BIZ, FORM, "C1");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.code).toBe("no_email");
    expect(res.error).toContain("Copy link instead");
  });
});
