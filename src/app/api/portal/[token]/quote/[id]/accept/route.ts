import { NextRequest, NextResponse } from "next/server";

import { consumeQuoteAcceptanceCapability } from "@/lib/lifecycle/quotes";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => null) as { acceptanceToken?: unknown } | null;
  if (typeof body?.acceptanceToken !== "string" || !body.acceptanceToken) {
    return NextResponse.json({ error: "This acceptance link is invalid or incomplete." }, { status: 403 });
  }

  try {
    await consumeQuoteAcceptanceCapability(createAdminClient(), {
      token: body.acceptanceToken,
      quoteId: id,
      createDeposit: false,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "This acceptance link is invalid, expired, or already used." }, { status: 403 });
  }
}
