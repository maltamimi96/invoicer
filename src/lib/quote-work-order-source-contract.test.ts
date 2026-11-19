import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("accepted quote to work-order source contract", () => {
  it("renders the action only to editable roles and switches Create to Open from the quote link", () => {
    const page = read("app/(dashboard)/quotes/[id]/page.tsx");
    const client = read("components/quotes/quote-detail-client.tsx");
    expect(page).toContain("canCreateWorkOrder={canEdit(role)}");
    expect(client).toContain('quote.status === "accepted" && (quote.work_order_id || canCreateWorkOrder)');
    expect(client).toContain('quote.work_order_id ? "Open work order" : "Create work order"');
    expect(client).toContain("createWorkOrderFromAcceptedQuote(quote.id)");
    expect(client).toContain("work_order_id: result.workOrderId");
    expect(client).toContain('href={`/leads/${quote.lead_id}`}');
  });

  it("keeps the server action business-derived and returns a minimal receipt", () => {
    const actions = read("lib/actions/quotes.ts");
    const handoff = actions.slice(
      actions.indexOf("export async function createWorkOrderFromAcceptedQuote"),
      actions.indexOf("export async function createQuote"),
    );
    expect(handoff).toContain('assertBusinessAction(supabase, user.id, businessId, "sales_write")');
    expect(handoff).toContain("createAcceptedQuoteWorkOrder(supabase");
    expect(handoff).toContain("workOrderId: result.workOrderId");
    expect(handoff).not.toContain("dispatchWebhook");
  });
});
