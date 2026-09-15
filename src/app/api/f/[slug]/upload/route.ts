import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/booking/public";
import type { OnboardingField } from "@/types/database";
import { validateFormUpload } from "@/lib/forms/upload-security";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

// Vercel rejects any serverless request body over 4.5MB, so a larger limit
// here would be a promise the platform breaks — the caller would get an opaque
// 413 from the edge instead of this route's message. Public uploads keep
// travelling through the route (rather than a signed URL straight to storage)
// because these endpoints are unauthenticated: the server-side size and type
// check is the only gate before bytes land in the bucket.
const MAX_BYTES = 4 * 1024 * 1024;

/** Public file/image upload for a form field (slug-gated, rate-limited). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ip = clientIp(req);
  if (!rateLimit(`formup:${slug}:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many uploads — please wait." }, { status: 429 });
  }

  const sb = createAdminClient();
  const { data: form } = await tbl(sb, "public_forms")
    .select("id, business_id, status, purpose, schema").eq("slug", slug).eq("purpose", "qualification").maybeSingle();
  if (!form || form.status !== "published") return NextResponse.json({ error: "Form not found" }, { status: 404 });

  let fd: FormData;
  try { fd = await req.formData(); } catch { return NextResponse.json({ error: "Bad request" }, { status: 400 }); }
  const file = fd.get("file");
  const fieldId = String(fd.get("field_id") ?? "");
  if (!(file instanceof File) || !fieldId) return NextResponse.json({ error: "file and field_id required" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "File must be under 4 MB" }, { status: 413 });

  const field = ((form.schema ?? []) as OnboardingField[]).find((x) => x.id === fieldId);
  if (!field || (field.type !== "file" && field.type !== "image")) return NextResponse.json({ error: "Unknown upload field" }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  let safe;
  try { safe = validateFormUpload(field.type, file.type, bytes); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "File rejected" }, { status: 415 }); }
  const path = `${form.business_id}/${form.id}/${randomBytes(18).toString("hex")}.${safe.extension}`;
  const { error } = await sb.storage.from("public-form-uploads").upload(path, bytes, { contentType: safe.mime, upsert: false });
  if (error) return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  return NextResponse.json({ path, name: `upload.${safe.extension}`, size: file.size, type: safe.mime });
}
