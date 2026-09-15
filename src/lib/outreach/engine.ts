/**
 * Outreach sequence engine — the multi-tenant port of the standalone
 * email-agent's sequencer.js.
 *
 * What changed in the port:
 *   · state.json            → outreach_enrollments (per business, RLS-scoped)
 *   · hardcoded 0/3/7/14    → per-step delay_days on a user-built sequence
 *   · hardcoded 100/run     → per-business daily_send_cap (+ per-campaign cap)
 *   · fire-any-time         → send window + send days, in the business's tz
 *   · stage + replied flag  → an outreach_messages row per send, tracked by the
 *                             Resend webhook (delivered/opened/clicked/bounced)
 *
 * Server-only. Called by the cron runner and by "send now" actions.
 */
import { randomBytes } from "node:crypto";
import { sendEmail, buildBusinessFrom } from "@/lib/email";
import { appUrl } from "@/lib/app-url";
import { renderOutreachEmail, mergeFields, resolveOutreachDesign } from "./render";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export { mergeFields };

/** Is `now` inside the business's configured send window + days? */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function withinSendWindow(settings: any, now = new Date()): boolean {
  const tz = settings.timezone || "Australia/Sydney";
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const wd = wdMap[get("weekday")] ?? 1;
  const days: number[] = settings.send_days ?? [1, 2, 3, 4, 5];
  if (!days.includes(wd)) return false;

  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const toMin = (t: string) => { const [h, m] = String(t).split(":"); return Number(h) * 60 + Number(m); };
  return mins >= toMin(settings.send_window_start ?? "08:00")
      && mins <= toMin(settings.send_window_end ?? "17:00");
}

export interface RunResult {
  sent: number; skipped: number; failed: number; completed: number;
  detail: { prospect: string; step: number; status: string }[];
}

/**
 * Send every enrollment that's due for this business, respecting caps, the
 * send window, and the suppression list. Advances or completes each one.
 */
export async function runOutreachForBusiness(
  sb: SB, businessId: string, opts: { ignoreWindow?: boolean; limit?: number } = {},
): Promise<RunResult> {
  const out: RunResult = { sent: 0, skipped: 0, failed: 0, completed: 0, detail: [] };

  const { data: settings } = await sb.from("outreach_settings").select("*").eq("business_id", businessId).maybeSingle();
  if (!settings?.enabled) return out;
  if (!opts.ignoreWindow && !withinSendWindow(settings)) return out;

  // Already sent today (business tz day boundary is close enough at UTC-day
  // granularity for a cap; the window check does the precise gating).
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count: sentToday } = await sb.from("outreach_messages")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId).gte("sent_at", since);

  const cap = Math.max(0, (settings.daily_send_cap ?? 50) - (sentToday ?? 0));
  const budget = Math.min(cap, opts.limit ?? cap);
  if (budget <= 0) return out;

  const [{ data: business }, { data: supp }] = await Promise.all([
    sb.from("businesses").select("name,email,logo_url").eq("id", businessId).maybeSingle(),
    sb.from("prospect_suppressions").select("email").eq("business_id", businessId),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const suppressed = new Set(((supp ?? []) as any[]).map((s) => String(s.email).toLowerCase()));
  const from = buildBusinessFrom({
    name: business?.name ?? "Kirei",
    localPart: settings.from_local_part || "outreach",
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workerId = `outreach:${randomBytes(12).toString("hex")}`;
  for (let claimed = 0; claimed < budget; claimed++) {
    const { data: claim, error: claimError } = await sb.rpc("claim_next_outreach_dispatch", {
      p_business_id: businessId,
      p_worker_id: workerId,
      p_lease_seconds: 60,
    }).limit(1).maybeSingle();
    if (claimError) throw new Error(claimError.message);
    if (!claim?.enrollment_id) break;

    const { data: enr, error: enrollmentError } = await sb.from("outreach_enrollments")
      .select("*, outreach_campaigns!inner(id,status,daily_cap,design), prospects!inner(id,name,email,company,title,website,status)")
      .eq("id", claim.enrollment_id)
      .eq("business_id", businessId)
      .maybeSingle();
    if (enrollmentError || !enr) throw new Error(enrollmentError?.message ?? "Claimed outreach enrollment is missing");
    const p = enr.prospects;
    const email = p?.email ? String(p.email).toLowerCase() : null;

    if (!email || suppressed.has(email)) {
      await sb.from("outreach_enrollments").update({
        status: "unsubscribed", next_send_at: null, stop_reason: !email ? "no email" : "suppressed",
        claim_token: null, lease_expires_at: null,
      }).eq("id", enr.id).eq("claim_token", claim.claim_token);
      out.skipped++;
      continue;
    }

    const nextOrder = (enr.current_step ?? 0) + 1;
    const { data: step } = await sb.from("outreach_sequence_steps").select("*")
      .eq("sequence_id", enr.sequence_id).eq("step_order", nextOrder).maybeSingle();

    // No further step → the sequence is finished.
    if (!step) {
      await sb.from("outreach_enrollments").update({
        status: "completed", next_send_at: null, completed_at: new Date().toISOString(),
        claim_token: null, lease_expires_at: null,
      }).eq("id", enr.id).eq("claim_token", claim.claim_token);
      out.completed++;
      continue;
    }

    // Unsubscribe token lives on the prospect (shared with one-off sends).
    let token: string | null = null;
    const { data: pRow } = await sb.from("prospects").select("unsub_token").eq("id", p.id).maybeSingle();
    token = pRow?.unsub_token ?? null;
    if (!token) {
      token = "u_" + randomBytes(16).toString("hex");
      await sb.from("prospects").update({ unsub_token: token }).eq("id", p.id);
    }

    const subject = mergeFields(step.subject, p);
    // Rendered through the SAME function the builder previews with, so what the
    // user saw is byte-for-byte what goes out (src/lib/outreach/render.ts).
    const html = renderOutreachEmail({
      body: step.body,
      // Business design, with this campaign's overrides layered on top.
      design: resolveOutreachDesign(settings, enr.outreach_campaigns?.design),
      businessName: business?.name ?? "us",
      businessLogoUrl: business?.logo_url ?? null,
      unsubUrl: `${appUrl()}/unsubscribe/${token}`,
      prospect: p,
    });

    // Resolve the next due date before crossing the irreversible dispatch
    // boundary, then atomically re-check promotion and persist the operation.
    const { data: following } = await sb.from("outreach_sequence_steps")
      .select("delay_days").eq("sequence_id", enr.sequence_id)
      .eq("step_order", nextOrder + 1).maybeSingle();
    const nextSendAt = following
      ? new Date(Date.now() + (following.delay_days ?? 0) * 86400000).toISOString()
      : null;
    const operationKey = `outreach:${enr.id}:step:${nextOrder}`;
    const { data: begun, error: beginError } = await sb.rpc("begin_outreach_dispatch", {
      p_business_id: businessId,
      p_enrollment_id: enr.id,
      p_claim_token: claim.claim_token,
      p_operation_key: operationKey,
      p_subject: subject,
      p_body_preview: step.body.slice(0, 200),
    }).single();

    if (beginError || !begun?.message_id) {
      // Promotion owns the row and clears its claim. Any other pre-send error
      // releases this claim for a later safe retry.
      if (!/no longer sendable/i.test(beginError?.message ?? "")) {
        await sb.from("outreach_enrollments").update({
          status: "active", claim_token: null, lease_expires_at: null,
          next_send_at: new Date(Date.now() + 15 * 60_000).toISOString(),
        }).eq("id", enr.id).eq("claim_token", claim.claim_token);
      }
      out.skipped++;
      out.detail.push({ prospect: p.email, step: nextOrder, status: "not_sent" });
      continue;
    }

    if (begun.dispatch_state === "already_started") {
      await sb.rpc("fail_outreach_dispatch", {
        p_business_id: businessId, p_message_id: begun.message_id,
        p_claim_token: claim.claim_token,
        p_error: "Prior provider dispatch outcome requires reconciliation",
        p_uncertain: true,
      });
      out.failed++;
      out.detail.push({ prospect: p.email, step: nextOrder, status: "uncertain" });
      continue;
    }

    try {
      const res = await sendEmail({
        to: begun.recipient, subject, html, from,
        replyTo: settings.reply_to || business?.email || undefined,
        tags: { business_id: businessId, doc_type: "outreach", doc_id: begun.message_id },
      });
      if (!res?.id) throw new Error("Provider accepted the dispatch without a receipt id");
      const { error: finalizeError } = await sb.rpc("finalize_outreach_dispatch", {
        p_business_id: businessId, p_message_id: begun.message_id,
        p_claim_token: claim.claim_token, p_provider_id: res.id,
        p_next_send_at: nextSendAt,
      });
      if (finalizeError) throw new Error(finalizeError.message);
      if (!following) out.completed++;

      await sb.from("prospect_activities").insert({
        business_id: businessId, prospect_id: p.id, type: "email", summary: subject,
      });
      const pPatch: Record<string, unknown> = { last_contacted_at: new Date().toISOString() };
      if (p.status === "new") pPatch.status = "contacted";
      await sb.from("prospects").update(pPatch).eq("id", p.id)
        .is("lead_id", null).neq("status", "converted");

      out.sent++;
      out.detail.push({ prospect: p.email, step: nextOrder, status: "sent" });
    } catch (e) {
      const message = e instanceof Error ? e.message : "provider dispatch outcome is uncertain";
      // Once begin commits, an exception can occur after the provider accepted
      // the request. Stop and reconcile; never retry the same operation.
      await sb.rpc("fail_outreach_dispatch", {
        p_business_id: businessId, p_message_id: begun.message_id,
        p_claim_token: claim.claim_token, p_error: message, p_uncertain: true,
      });
      out.failed++;
      out.detail.push({ prospect: p.email, step: nextOrder, status: "uncertain" });
    }

    if (settings.seconds_between_sends > 0) await sleep(settings.seconds_between_sends * 1000);
  }

  return out;
}

/**
 * Enrol prospects matching a campaign's filter that aren't already in it.
 * Returns how many were added.
 */
export async function autoEnroll(sb: SB, businessId: string, campaignId: string): Promise<number> {
  const { data: c } = await sb.from("outreach_campaigns").select("*").eq("id", campaignId)
    .eq("business_id", businessId).maybeSingle();
  if (!c?.sequence_id || !c.auto_enroll) return 0;

  let q = sb.from("prospects").select("id").eq("business_id", businessId).not("email", "is", null);
  const f = c.filter ?? {};
  if (f.status?.length) q = q.in("status", f.status);
  if (f.sources?.length) q = q.in("source", f.sources);
  if (f.tags?.length) q = q.overlaps("tags", f.tags);
  const { data: candidates } = await q.limit(5000);
  if (!candidates?.length) return 0;

  const { data: existing } = await sb.from("outreach_enrollments")
    .select("prospect_id").eq("campaign_id", campaignId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const already = new Set(((existing ?? []) as any[]).map((e) => e.prospect_id));

  // First step's delay decides when the initial email is due.
  const { data: first } = await sb.from("outreach_sequence_steps").select("delay_days")
    .eq("sequence_id", c.sequence_id).eq("step_order", 1).maybeSingle();
  const dueAt = new Date(Date.now() + (first?.delay_days ?? 0) * 86400000).toISOString();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (candidates as any[])
    .filter((p) => !already.has(p.id))
    .map((p) => ({
      business_id: businessId, campaign_id: campaignId, prospect_id: p.id,
      sequence_id: c.sequence_id, current_step: 0, next_send_at: dueAt, status: "active",
    }));
  if (!rows.length) return 0;

  const { error } = await sb.from("outreach_enrollments").insert(rows);
  if (error) throw error;
  return rows.length;
}

/** Stop every active enrollment for a prospect (bounce, reply, unsubscribe). */
export async function stopEnrollments(
  sb: SB, businessId: string, prospectId: string,
  status: "bounced" | "replied" | "unsubscribed" | "stopped", reason?: string,
): Promise<void> {
  await sb.from("outreach_enrollments").update({
    status, next_send_at: null, stop_reason: reason ?? status,
  }).eq("business_id", businessId).eq("prospect_id", prospectId).eq("status", "active");
}
