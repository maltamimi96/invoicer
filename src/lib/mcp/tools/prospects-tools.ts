/**
 * MCP tools for the Prospects plugin. Scopes: prospects:read / prospects:write
 * (convert also needs leads:write). Bulk + outreach tools land with those PRs.
 */
import { z } from "zod";
import { assertScope, t, text, errorText } from "../context";
import { ctxFrom, UUID, type ToolFn } from "./shared";
import { sendToProspects } from "@/lib/prospects/outreach";
import { ilikeAcross } from "@/lib/pg-filter";
import { promoteProspectToLead } from "@/lib/lifecycle/prospects";
import { fetchProspectActivityTimeline, prospectActivityRoleMayRead } from "@/lib/prospects/activity";
import { resolveBusinessRole } from "@/lib/authz/business-action-server";
import { assertProspectStatusPatchAllowed } from "@/lib/prospects/status-policy";
import { normalizeOptionalEmail } from "@/lib/contacts/email";
import { normalizeOptionalPhone } from "@/lib/contacts/phone";
import { normalizeContactInput } from "@/lib/contacts/input";
import { deleteProspectRecords } from "@/lib/prospects/delete";

const STATUS = z.enum(["new", "contacted", "responded", "qualified", "unqualified", "converted"]);
const PFIELDS = {
  name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(),
  company: z.string().optional(), title: z.string().optional(), website: z.string().optional(),
  source: z.string().optional(), status: STATUS.optional(), tags: z.array(z.string()).optional(), notes: z.string().optional(),
};
const clean = (v?: string) => (v?.trim() ? v.trim() : null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function row(businessId: string, userId: string, p: any) {
  const contacts = normalizeContactInput(p);
  return {
    business_id: businessId, user_id: userId, name: clean(p.name), email: contacts.email ?? null,
    phone: contacts.phone ?? null, company: clean(p.company), title: clean(p.title), website: clean(p.website),
    source: clean(p.source) ?? "import", status: p.status ?? "new", tags: p.tags ?? [], notes: clean(p.notes), custom_fields: p.custom_fields ?? {},
  };
}

export function registerProspectTools(tool: ToolFn): void {
  tool("list_prospects", "List prospects (cold outreach list). Filter by status / tag / free-text search.",
    { status: STATUS.optional(), search: z.string().optional(), tag: z.string().optional(), limit: z.number().int().min(1).max(500).optional() },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:read");
      let q = t(ctx, "prospects").select("id, name, email, company, phone, source, status, tags, last_contacted_at, lead_id, created_at")
        .eq("business_id", ctx.businessId).order("created_at", { ascending: false }).limit(args.limit ?? 200);
      if (args.status) q = q.eq("status", args.status);
      if (args.tag) q = q.contains("tags", [args.tag]);
      if (args.search?.trim()) q = q.or(ilikeAcross(["name", "email", "company"], args.search.trim()));
      const { data, error } = await q;
      if (error) throw error;
      return text(data);
    });

  tool("get_prospect", "Get one prospect with all fields.",
    { prospect_id: UUID },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:read");
      const { data } = await t(ctx, "prospects").select("*").eq("id", args.prospect_id).eq("business_id", ctx.businessId).maybeSingle();
      if (!data) return errorText("Prospect not found");
      return text(data);
    });

  tool("list_prospect_activities", "List a prospect's notes, emails and authoritative conversion history.",
    { prospect_id: UUID, limit: z.number().int().min(1).max(100).optional() },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:read");
      const role = await resolveBusinessRole(ctx.sb, ctx.userId, ctx.businessId);
      if (!prospectActivityRoleMayRead(role)) throw new Error("Forbidden");
      return text(await fetchProspectActivityTimeline(ctx.sb, ctx.businessId, args.prospect_id, args.limit ?? 100));
    });

  tool("create_prospect", "Add a prospect to the cold list.",
    PFIELDS,
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      const { data, error } = await t(ctx, "prospects").insert({ ...row(ctx.businessId, ctx.userId, args), source: clean(args.source) ?? "manual" }).select("id").single();
      if (error) return errorText(String(error.message ?? "").includes("idx_prospects_biz_email") ? "A prospect with that email already exists." : String(error.message));
      return text({ created: true, prospect_id: data.id });
    });

  tool("import_prospects", "Bulk-import prospects (deduped by email — existing emails are skipped). Great for CSV/list ingestion.",
    { prospects: z.array(z.object(PFIELDS)).min(1).max(1000) },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      const { data: existing } = await t(ctx, "prospects").select("email").eq("business_id", ctx.businessId).not("email", "is", null);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const seen = new Set(((existing ?? []) as any[]).map((r) => String(r.email).toLowerCase()));
      const toInsert: unknown[] = []; let skipped = 0;
      for (const p of args.prospects) {
        const r = row(ctx.businessId, ctx.userId, p);
        if (r.email && seen.has(r.email)) { skipped++; continue; }
        if (r.email) seen.add(r.email);
        toInsert.push(r);
      }
      if (toInsert.length) { const { error } = await t(ctx, "prospects").insert(toInsert); if (error) throw error; }
      return text({ imported: toInsert.length, skipped });
    });

  tool("update_prospect", "Update a prospect's fields or status.",
    { prospect_id: UUID, ...PFIELDS },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      const { prospect_id, ...rest } = args;
      const normalizedEmail = rest.email === undefined ? undefined : normalizeOptionalEmail(rest.email);
      const normalizedPhone = rest.phone === undefined ? undefined : normalizeOptionalPhone(rest.phone);
      const { data: current, error: currentError } = await t(ctx, "prospects")
        .select("status, lead_id").eq("id", prospect_id).eq("business_id", ctx.businessId).maybeSingle();
      if (currentError || !current) return errorText("Prospect not found or unavailable.");
      assertProspectStatusPatchAllowed(current, rest.status);
      const c = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
      if ("email" in c) c.email = normalizedEmail;
      if ("phone" in c) c.phone = normalizedPhone;
      if (Object.keys(c).length === 0) return errorText("No fields to update.");
      const { error } = await t(ctx, "prospects").update(c).eq("id", prospect_id).eq("business_id", ctx.businessId);
      if (error) throw error;
      return text({ updated: true });
    });

  tool("delete_prospect", "Delete a prospect.",
    { prospect_id: UUID },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      await deleteProspectRecords(ctx.sb, ctx.businessId, [args.prospect_id]);
      return text({ deleted: true });
    });

  tool("bulk_update_prospects", "Set status / source on many prospects at once (by ids).",
    { prospect_ids: z.array(UUID).min(1).max(1000), status: STATUS.optional(), source: z.string().optional() },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      const c: Record<string, unknown> = {};
      if (args.status) c.status = args.status;
      if (args.source !== undefined) c.source = clean(args.source);
      if (Object.keys(c).length === 0) return errorText("Nothing to update.");
      const { error } = await t(ctx, "prospects").update(c).in("id", args.prospect_ids).eq("business_id", ctx.businessId);
      if (error) throw error;
      return text({ updated: args.prospect_ids.length });
    });

  tool("bulk_delete_prospects", "Delete many prospects at once (by ids).",
    { prospect_ids: z.array(UUID).min(1).max(1000) },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write");
      const deleted = await deleteProspectRecords(ctx.sb, ctx.businessId, args.prospect_ids);
      return text({ deleted });
    });

  tool("email_prospects", "Email one or more prospects (merge fields {{first_name}} {{name}} {{company}}). Adds an unsubscribe link + skips suppressed contacts. Requires email:send.",
    { prospect_ids: z.array(UUID).min(1).max(500), subject: z.string().min(1), body: z.string().min(1) },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write"); assertScope(ctx, "email:send");
      const res = await sendToProspects(ctx.sb, ctx.businessId, ctx.userId, args.prospect_ids, args.subject, args.body);
      return text(res);
    });

  tool("convert_prospect", "Atomically convert a prospect into its source opportunity and stop future outreach.",
    { prospect_id: UUID },
    async (args, extra) => {
      const ctx = ctxFrom(extra); assertScope(ctx, "prospects:write"); assertScope(ctx, "leads:write");
      const result = await promoteProspectToLead(ctx.sb, {
        businessId: ctx.businessId,
        prospectId: args.prospect_id,
        actorUserId: ctx.userId,
        promotionKey: `prospect:${args.prospect_id}`,
      });
      if (result.kind === "review_required") return text(result);
      return text({ converted: true, kind: result.kind, lead_id: result.leadId, account_id: result.accountId });
    });
}
