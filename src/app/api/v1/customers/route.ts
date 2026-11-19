/**
 * POST /api/v1/customers  — Create a customer from an external source
 * GET  /api/v1/customers  — List customers
 *
 * Auth: Per-business API key (Authorization: Bearer inv_xxx)
 * Scopes: customers:write (POST), customers:read (GET)
 */

import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authenticateApiKey, requireScope } from "@/lib/api-auth";
import { dispatchWebhook } from "@/lib/webhooks";
import { createLeadAccount } from "@/lib/lifecycle/accounts";
import { filterLifecycleAccounts, listLifecycleAccounts } from "@/lib/lifecycle/customer-reads";

function err(msg: string, status: number) {
  return NextResponse.json({ error: msg }, { status });
}

export async function POST(req: NextRequest) {
  const ctx = await authenticateApiKey(req);
  if (!ctx) return err("Unauthorized", 401);
  if (!requireScope(ctx.scopes, "customers:write")) return err("Forbidden: missing customers:write scope", 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return err("Invalid JSON", 400); }

  const { name, email, phone, company, address, city, postcode, country, tax_number, notes, operation_id } =
    body as Record<string, string>;

  if (!name) return err("name is required", 400);
  if (!operation_id) return err("operation_id is required for idempotency", 400);

  const sb = createAdminClient();
  try {
    const created = await createLeadAccount(sb, {
      businessId: ctx.businessId,
      actorUserId: ctx.userId,
      operationKey: operation_id,
      name, email, phone, company, address, city, postcode, country, taxNumber: tax_number, notes,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (sb as any).from("customers")
      .select("id, name, email, company, lifecycle_stage")
      .eq("id", created.accountId).eq("business_id", ctx.businessId).single();
    dispatchWebhook(ctx.businessId, "lead.created", { ...data, id: created.leadId, account_id: data.id });
    return NextResponse.json({ ok: true, account: data, lead_id: created.leadId }, { status: created.kind === "created" ? 201 : 200 });
  } catch (error) {
    console.error("Lead account create error:", error);
    return err("Failed to create lead account", 500);
  }
}

export async function GET(req: NextRequest) {
  const ctx = await authenticateApiKey(req);
  if (!ctx) return err("Unauthorized", 401);
  if (!requireScope(ctx.scopes, "customers:read")) return err("Forbidden: missing customers:read scope", 403);

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search");
  const limit = parseInt(searchParams.get("limit") || "50");

  const sb = createAdminClient();
  try {
    const accounts = await listLifecycleAccounts(sb, ctx.businessId, "customer");
    const customers = filterLifecycleAccounts(accounts, search, limit).map(({
      id, name, email, phone, company, address, city, postcode, country,
    }) => ({ id, name, email, phone, company, address, city, postcode, country }));
    return NextResponse.json({ customers, count: customers.length });
  } catch {
    return err("Failed to fetch customers", 500);
  }
}
