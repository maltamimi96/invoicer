import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { requireCron } from "@/lib/cron-auth";
import {
  processLeadWebhookDeliveryWave,
  type LeadWebhookDb,
} from "@/lib/lifecycle/lead-webhook-effects";
import { leadWebhookWorkerEnabled } from "@/lib/lifecycle/lead-webhook-worker-policy";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const denied = requireCron(request);
  if (denied) return denied;
  if (!leadWebhookWorkerEnabled(process.env.LEAD_WEBHOOK_WORKER_ENABLED)) {
    console.error("[cron.lead-lifecycle-webhooks] worker is disabled — refusing to run");
    return NextResponse.json({ ok: false, error: "Lead webhook worker is disabled" }, { status: 503 });
  }

  try {
    const result = await processLeadWebhookDeliveryWave(
      createAdminClient() as unknown as LeadWebhookDb,
      `lead-webhook:${randomUUID()}`,
    );
    return NextResponse.json({ ok: true, ...result });
  } catch {
    console.error("[cron.lead-lifecycle-webhooks] worker run failed");
    return NextResponse.json({ ok: false, error: "Lead webhook worker failed" }, { status: 500 });
  }
}

