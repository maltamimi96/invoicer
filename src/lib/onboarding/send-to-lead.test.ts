/**
 * Regression tests for the second, unbuilt half of the owner-reported bug:
 *
 *   "a prospect without an email made it a lead. I tried sending a form to
 *    them, it wouldn't recognise the new email, keeps saying no email"
 *
 * `sendOnboardingFormFor` (the generic sender) talks about "the customer" and
 * a "Copy link" button — both true on the customer profile screen, where that
 * button exists. `sendOnboardingFormToLead` is what actually runs when the
 * failure is felt, on the lead detail page, which has neither a customer
 * label nor a Copy link button. These tests pin that the lead-facing wrapper
 * re-words the message for where it's shown, tells "no email anywhere" (a
 * dead end you have to fix by hand) apart from a merely invalid one, and that
 * the "lead has an email but its linked contact doesn't" case is no longer
 * reachable as an error at all — `ensureContactForLead`'s backfill (fixed in
 * promote.ts) closes it before this code ever runs, so sending just works.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
  buildBusinessFrom: vi.fn(() => "Kirei <onboarding@kireihq.com>"),
}));
vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://app.kirei.test" }));
vi.mock("./crypto", () => ({ secureFieldsAvailable: () => true }));

import { sendOnboardingFormToLead } from "./send";
import { sendEmail } from "@/lib/email";

beforeEach(() => { vi.clearAllMocks(); });

type Row = Record<string, unknown>;
type State = Record<string, Record<string, Row>>;

/**
 * Generic-enough fake for every table this path touches: leads, customers,
 * businesses, onboarding_forms, onboarding_requests, customer_portal_tokens.
 * Same chained-filter-collector idiom as backfill-contact.test.ts and
 * promote.test.ts; `is`/`or`/`neq`/`not` are accepted and ignored because
 * none of these tests exercise the rows they'd need to actually filter.
 */
function makeSb(state: State) {
  let nextId = 1;
  const rowsOf = (t: string) => Object.values(state[t] ?? {});
  const matches = (r: Row, f: Row) => Object.entries(f).every(([k, v]) => r[k] === v);

  const from = (table: string) => {
    const filters: Row = {};
    let selected = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = {
      select() { selected = true; return api; },
      eq(c: string, v: unknown) { filters[c] = v; return api; },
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
  return { from };
}

const BIZ = "biz-1";
const FORM = "form-1";

function baseState(): State {
  return {
    onboarding_forms: {
      [FORM]: { id: FORM, business_id: BIZ, name: "Intake", status: "published", purpose: "qualification", schema: [{ id: "f1", type: "text" }] },
    },
    businesses: { [BIZ]: { id: BIZ, name: "Kirei Roofing", email: "hello@kireiroofing.example" } },
    onboarding_requests: {},
    customer_portal_tokens: {},
    leads: {},
    customers: {},
  };
}

describe("sending an onboarding form to a lead — the message the owner actually sees", () => {
  it('tells the truth and points at the lead screen when there is no email anywhere ("no_email")', async () => {
    const state = baseState();
    state.leads.L1 = {
      id: "L1", business_id: BIZ, user_id: "u1", name: "Roof job",
      email: null, phone: null, address: null, suburb: null,
      customer_id: "C1", source: "google", status: "contacted",
    };
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Roof job", email: null, phone: null, address: null, city: null };
    const sb = makeSb(state);

    const res = await sendOnboardingFormToLead(sb, BIZ, FORM, "L1");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.code).toBe("no_email");
    expect(res.error).toContain("This lead has no email address anywhere");
    expect(res.error).toContain("Edit contact");
    // The words this used to say, that are false or a dead end on this screen.
    expect(res.error).not.toContain("customer");
    expect(res.error).not.toContain("Copy link");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("self-heals and actually sends when the lead has an email but its linked contact doesn't", async () => {
    const state = baseState();
    state.leads.L1 = {
      id: "L1", business_id: BIZ, user_id: "u1", name: "Roof job",
      email: "roofer@example.com", phone: null, address: null, suburb: null,
      customer_id: "C1", source: "google", status: "contacted",
    };
    // Minted earlier from the email-less prospect — the exact bug shape.
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Roof job", email: null, phone: null, address: null, city: null };
    const sb = makeSb(state);

    const res = await sendOnboardingFormToLead(sb, BIZ, FORM, "L1");

    expect(res.ok).toBe(true);
    // The gap the owner hit is closed before the email check ever runs.
    expect(state.customers.C1.email).toBe("roofer@example.com");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((sendEmail as any).mock.calls[0][0].to).toBe("roofer@example.com");
  });

  it('tells the truth and points at the lead screen for a malformed address ("invalid_email")', async () => {
    const state = baseState();
    state.leads.L1 = {
      id: "L1", business_id: BIZ, user_id: "u1", name: "Roof job",
      email: "roofer@example.com", phone: null, address: null, suburb: null,
      customer_id: "C1", source: "google", status: "contacted",
    };
    // Set directly on the contact, not blank — backfill (gap-fill only) must
    // never touch it, so the lead's good email can't paper over this.
    state.customers.C1 = { id: "C1", business_id: BIZ, name: "Roof job", email: "bad,address@example.com", phone: null, address: null, city: null };
    const sb = makeSb(state);

    const res = await sendOnboardingFormToLead(sb, BIZ, FORM, "L1");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.code).toBe("invalid_email");
    expect(res.error).toContain("doesn't look valid");
    expect(res.error).toContain("Edit contact");
    expect(res.error).not.toContain("Copy link");
    // Never silently overwritten by the gap-fill-only backfill.
    expect(state.customers.C1.email).toBe("bad,address@example.com");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("the two failure messages actually differ from each other", async () => {
    const noEmailState = baseState();
    noEmailState.leads.L1 = {
      id: "L1", business_id: BIZ, user_id: "u1", name: "A",
      email: null, phone: null, address: null, suburb: null, customer_id: "C1", source: "google", status: "contacted",
    };
    noEmailState.customers.C1 = { id: "C1", business_id: BIZ, name: "A", email: null, phone: null, address: null, city: null };
    const noEmailRes = await sendOnboardingFormToLead(makeSb(noEmailState), BIZ, FORM, "L1");

    const invalidState = baseState();
    invalidState.leads.L2 = {
      id: "L2", business_id: BIZ, user_id: "u1", name: "B",
      email: "b@example.com", phone: null, address: null, suburb: null, customer_id: "C2", source: "google", status: "contacted",
    };
    invalidState.customers.C2 = { id: "C2", business_id: BIZ, name: "B", email: "bad,addr@example.com", phone: null, address: null, city: null };
    const invalidRes = await sendOnboardingFormToLead(makeSb(invalidState), BIZ, FORM, "L2");

    expect(noEmailRes.ok).toBe(false);
    expect(invalidRes.ok).toBe(false);
    if (noEmailRes.ok || invalidRes.ok) throw new Error("unreachable");
    expect(noEmailRes.error).not.toBe(invalidRes.error);
    expect(noEmailRes.code).not.toBe(invalidRes.code);
  });
});
