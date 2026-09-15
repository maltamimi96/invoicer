/**
 * Regression tests for the owner-reported bug:
 *
 *   "a prospect without an email made it a lead. I tried sending a form to
 *    them, it wouldn't recognise the new email, keeps saying no email"
 *
 * The mechanism: a lead's linked `customers` row is minted ONCE, copying
 * whatever the lead knew at that instant. Google Places sourcing creates
 * prospects with no email by design, so that row was minted with a null email.
 * Editing the lead afterwards writes `leads.email` only — while every sender
 * (onboarding forms, quotes, invoices, contracts) reads `customers.email`.
 * `ensureContactForLead` returned early on `lead.customer_id` without ever
 * looking again, so the lead was permanently un-emailable with no way to fix
 * it from the lead screen.
 *
 * These pin the fix and, more importantly, would have caught the original.
 */
import { describe, it, expect } from "vitest";
import { ensureContactForLead } from "./promote";

type Row = Record<string, unknown>;

function makeSb(state: { leads: Record<string, Row>; customers: Record<string, Row> }) {
  const rowsOf = (t: string) => Object.values(state[t as "leads" | "customers"] ?? {});
  const matches = (r: Row, f: Row) => Object.entries(f).every(([k, v]) => r[k] === v);
  let nextId = 1;

  const from = (table: string) => {
    const filters: Row = {};
    let selected = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = {
      select() { selected = true; return api; },
      eq(c: string, v: unknown) { filters[c] = v; return api; },
      ilike(c: string, v: unknown) { filters[c] = v; return api; },
      not() { return api; },
      in() { return api; },
      limit() { return api; },
      maybeSingle() {
        return Promise.resolve({ data: rowsOf(table).find((r) => matches(r, filters)) ?? null, error: null });
      },
      single() { return api.maybeSingle(); },
      insert(row: Row) {
        const id = `c-${nextId++}`;
        state.customers[id] = { id, ...row };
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
  const rpc = (name: string, args: Row) => ({
    single: async () => {
      if (name !== "ensure_account_for_lead") {
        return { data: null, error: { message: `unexpected RPC ${name}` } };
      }
      const lead = state.leads[String(args.p_lead_id)];
      if (!lead || lead.business_id !== args.p_business_id) {
        return { data: null, error: { message: "Lead not found" } };
      }
      const id = `c-${nextId++}`;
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
  return { from, rpc, state };
}

const BIZ = "biz-1";

/** The exact starting state the owner described. */
function emailLessProspectTurnedLead(): { leads: Record<string, Row>; customers: Record<string, Row> } {
  return {
    leads: {
      L1: {
        id: "L1", business_id: BIZ, user_id: "u1", name: "Roof job",
        email: null, phone: null, address: null, suburb: null,
        customer_id: "C1", source: "manual", status: "contacted",
      },
    },
    customers: {
      // Minted earlier from the email-less lead. This is the row every sender reads.
      C1: { id: "C1", business_id: BIZ, name: "Roof job", email: null, phone: null, address: null, city: null },
    },
  };
}

describe("a linked contact is backfilled from its lead", () => {
  it("fills the contact's missing email once the lead has one (the reported bug)", async () => {
    const state = emailLessProspectTurnedLead();
    const sb = makeSb(state);

    // The owner adds the email to the lead.
    state.leads.L1.email = "roofer@example.com";

    // Anything that needs the contact — sending a form, quoting, invoicing.
    const res = await ensureContactForLead(sb, BIZ, "L1");

    expect(res).toEqual({ customerId: "C1", created: false });
    // The row the sender actually reads now has the address.
    expect(state.customers.C1.email).toBe("roofer@example.com");
  });

  it("never overwrites an address someone deliberately set on the contact", async () => {
    const state = emailLessProspectTurnedLead();
    state.customers.C1.email = "accounts@example.com";  // corrected on the contact
    state.leads.L1.email = "stale@example.com";          // older value on the lead
    const sb = makeSb(state);

    await ensureContactForLead(sb, BIZ, "L1");

    expect(state.customers.C1.email).toBe("accounts@example.com");
  });

  it("treats an empty string as missing, not as a value", async () => {
    const state = emailLessProspectTurnedLead();
    state.customers.C1.email = "   ";
    state.leads.L1.email = "roofer@example.com";
    const sb = makeSb(state);

    await ensureContactForLead(sb, BIZ, "L1");
    expect(state.customers.C1.email).toBe("roofer@example.com");
  });

  it("fills phone, address and city too — suburb maps to city", async () => {
    const state = emailLessProspectTurnedLead();
    Object.assign(state.leads.L1, {
      email: "a@b.c", phone: "0400 000 000", address: "12 Roof St", suburb: "Bondi",
    });
    const sb = makeSb(state);

    await ensureContactForLead(sb, BIZ, "L1");

    expect(state.customers.C1).toMatchObject({
      email: "a@b.c", phone: "0400 000 000", address: "12 Roof St", city: "Bondi",
    });
  });

  it("does nothing when the lead has nothing to give", async () => {
    const state = emailLessProspectTurnedLead();
    const sb = makeSb(state);

    const res = await ensureContactForLead(sb, BIZ, "L1");

    expect(res.created).toBe(false);
    expect(state.customers.C1.email).toBeNull();
  });

  it("still creates a contact when the lead has none, and does not disturb that path", async () => {
    const state = {
      leads: {
        L2: {
          id: "L2", business_id: BIZ, user_id: "u1", name: "New enquiry",
          email: "new@example.com", phone: null, address: null, suburb: null,
          customer_id: null, source: "website", status: "new",
        },
      },
      customers: {} as Record<string, Row>,
    };
    const sb = makeSb(state);

    const res = await ensureContactForLead(sb, BIZ, "L2");

    expect(res.created).toBe(true);
    expect(Object.values(state.customers)[0]).toMatchObject({ email: "new@example.com" });
  });
});
