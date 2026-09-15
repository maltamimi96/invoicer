import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";

import { requireCron } from "@/lib/cron-auth";
import { projectPendingPayments } from "@/lib/lifecycle/projector";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const denied = requireCron(request);
  if (denied) return denied;

  try {
    const result = await projectPendingPayments(
      createAdminClient(),
      `payment-lifecycle:${randomUUID()}`,
      25,
    );
    if (result.projected > 0) {
      revalidatePath("/dashboard");
      revalidatePath("/invoices");
      revalidatePath("/customers");
      revalidatePath("/leads");
    }
    return NextResponse.json({ ok: result.failed === 0, ...result }, { status: result.failed ? 500 : 200 });
  } catch (error) {
    console.error("[cron.payment-lifecycle] projection failed", error);
    return NextResponse.json({ ok: false, error: "Payment projection failed" }, { status: 500 });
  }
}
