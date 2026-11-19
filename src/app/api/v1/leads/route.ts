/**
 * POST /api/v1/leads  — Create a lead from an external source (landing page, etc.)
 * GET  /api/v1/leads  — List leads (with optional ?status= filter)
 *
 * Auth: Per-business API key (Authorization: Bearer inv_xxx)
 * Scopes: leads:write (POST), leads:read (GET)
 */

import { NextRequest, NextResponse } from "next/server";
import { emitAutomationEvent } from "@/lib/automations/emit";
import { createAdminClient } from "@/lib/supabase/admin";
import { authenticateApiKey, requireScope } from "@/lib/api-auth";
import { dispatchWebhook } from "@/lib/webhooks";
import { LeadIntakeInputError, parseLeadIntakeInput } from "@/lib/leads/intake-input";
import { ingestLegacyLead } from "@/lib/leads/legacy-ingest";

function err(msg: string, status: number) {
  return NextResponse.json({ error: msg }, { status });
}

export async function POST(req: NextRequest) {
  const ctx = await authenticateApiKey(req);
  if (!ctx) return err("Unauthorized", 401);
  if (!requireScope(ctx.scopes, "leads:write")) return err("Forbidden: missing leads:write scope", 403);

  let body: unknown;
  try { body = await req.json(); } catch { return err("Invalid JSON", 400); }

  let input;
  try {
    input = parseLeadIntakeInput(body, { defaultSource: "landing-page", restSourceCompatibility: true });
  } catch (error) {
    if (error instanceof LeadIntakeInputError) return err(error.message, 400);
    return err("Invalid request", 400);
  }

  const sb = createAdminClient();
  // Route through upsert_lead so external integrations (landing pages,
  // Zapier, scrapers) can post the same prospect repeatedly without
  // creating duplicates — sources/source_refs/last_seen_at are appended.
  let data;
  try {
    data = await ingestLegacyLead(sb, { businessId: ctx.businessId, userId: ctx.userId }, input);
  } catch {
    return err("Failed to create lead", 500);
  }

  // Backfill UTM fields directly (they're not part of upsert_lead's surface).
  // This remains non-atomic with the legacy RPC for compatibility; failures are
  // surfaced before any webhook or automation effect is emitted.
  if (input.utmSource || input.utmMedium || input.utmCampaign) {
    const patch: Record<string, string | null> = {};
    if (input.utmSource)   patch.utm_source   = input.utmSource;
    if (input.utmMedium)   patch.utm_medium   = input.utmMedium;
    if (input.utmCampaign) patch.utm_campaign = input.utmCampaign;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: patched, error: patchError } = await (sb as any).from("leads")
        .update(patch)
        .eq("id", data.id)
        .eq("business_id", ctx.businessId)
        .select("id, business_id")
        .single();
      if (patchError || patched?.id !== data.id || patched?.business_id !== ctx.businessId) {
        return err(
          "Lead may already have been saved, but attribution failed. Retrying may reuse or create a lead.",
          500,
        );
      }
    } catch {
      return err(
        "Lead may already have been saved, but attribution failed. Retrying may reuse or create a lead.",
        500,
      );
    }
  }

  dispatchWebhook(ctx.businessId, "lead.created", data);
  // Awaited, unlike the webhook above: leads posted by an external integration
  // deserve the same automations as ones typed in by hand.
  await emitAutomationEvent(sb, ctx.businessId, "lead.created", "lead", data.id);
  return NextResponse.json({ ok: true, lead: data }, { status: 201 });
}

export async function GET(req: NextRequest) {
  const ctx = await authenticateApiKey(req);
  if (!ctx) return err("Unauthorized", 401);
  if (!requireScope(ctx.scopes, "leads:read")) return err("Forbidden: missing leads:read scope", 403);

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const limit = parseInt(searchParams.get("limit") || "50");

  const sb = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (sb as any)
    .from("leads")
    .select("*")
    .eq("business_id", ctx.businessId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (status) query = query.eq("status", status);

  const { data, error } = await query;
  if (error) return err("Failed to fetch leads", 500);

  return NextResponse.json({ leads: data, count: data?.length ?? 0 });
}
