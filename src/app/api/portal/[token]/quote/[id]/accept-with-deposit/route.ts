import { NextRequest, NextResponse } from "next/server";

import { consumeQuoteAcceptanceCapability } from "@/lib/lifecycle/quotes";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const { token, id } = await params;
  const body = await request.json().catch(() => null) as { acceptanceToken?: unknown } | null;
  if (typeof body?.acceptanceToken !== "string" || !body.acceptanceToken) {
    return NextResponse.json({ error: "This acceptance link is invalid or incomplete." }, { status: 403 });
  }

  try {
    const accepted = await consumeQuoteAcceptanceCapability(createAdminClient(), {
      token: body.acceptanceToken,
      quoteId: id,
      createDeposit: true,
    });
    if (!accepted.depositInvoiceId) throw new Error("Deposit invoice was not created");
    return NextResponse.json({
      ok: true,
      redirect: `/api/stripe/checkout?invoice=${accepted.depositInvoiceId}&token=${encodeURIComponent(token)}`,
    });
  } catch {
    return NextResponse.json({ error: "This acceptance link is invalid, expired, already used, or not eligible for a deposit." }, { status: 403 });
  }
}
