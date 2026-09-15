/**
 * Sending a public (Form Builder) form to someone you already have.
 *
 * The public form is built for strangers: a submission at /f/<slug> calls
 * upsert_lead and creates the person. Send that same link to an existing lead
 * and you get a second record of someone already in your pipeline.
 *
 * An invite fixes the direction: one token, one form, one known person. The
 * submit route resolves it and attaches the submission to them, skipping lead
 * creation entirely.
 *
 * Plain module — no "use server", so actions, routes and crons can all use it.
 */
import { createHash, randomBytes } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { sendEmail, buildBusinessFrom } from "@/lib/email";
import { assertFormMayBeSent, type FormPurpose } from "@/lib/lifecycle/forms";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any;
const tbl = (sb: Sb, name: string) => sb.from(name);

/** Who the form is for. Exactly one, matching the DB's CHECK. */
export type FormSubject =
  | { kind: "lead"; id: string }
  | { kind: "customer"; id: string };

export type SendFormResult =
  | { ok: true; invite_id: string; url: string; emailed: boolean }
  | { ok: false; error: string };

export function inviteUrl(slug: string, token: string): string {
  return `${appUrl()}/f/${slug}?i=${token}`;
}

/** @deprecated Invite identity is resolved only while atomically consuming it. */
export async function resolveInvite(
  _sb: Sb, _formId: string, token: string | null | undefined,
): Promise<null> {
  if (!token) return null;
  throw new Error("Public form invites must be consumed atomically");
}

/**
 * Resolve an invite token to its subject.
 *
 * Returns null for anything not currently usable — unknown, expired, wrong
 * form. The caller then treats the submission as ordinary public traffic
 * rather than rejecting it: someone answering a form they were sent should
 * never see an error because the link aged out. Their answers still land; they
 * just arrive unattached.
 */
export async function consumePublicFormInvite(
  sb: Sb, formId: string, token: string, answers: Record<string, unknown>, meta: Record<string, unknown>,
): Promise<{ submission_id: string; business_id: string; form_id: string; lead_id: string | null; customer_id: string | null }> {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data, error } = await sb.rpc("consume_public_form_invite", {
    p_token_hash: tokenHash, p_form_id: formId, p_answers: answers, p_meta: meta,
  }).single();
  if (error || !data?.submission_id) throw new Error("This form invitation is invalid, expired, revoked, or already used");
  return data;
}

/**
 * Mint (or reuse) an invite and optionally email it.
 *
 * Expected failures are RETURNED — Next masks thrown server-action messages in
 * production, and "this form isn't published yet" is a message someone needs.
 */
export async function sendPublicFormTo(
  sb: Sb,
  businessId: string,
  formId: string,
  subject: FormSubject,
  opts: { email?: boolean; createdBy?: string | null } = {},
): Promise<SendFormResult> {
  const [{ data: form }, { data: person }, { data: biz }] = await Promise.all([
    tbl(sb, "public_forms").select("id, name, slug, status, purpose, schema")
      .eq("id", formId).eq("business_id", businessId).maybeSingle(),
    tbl(sb, subject.kind === "lead" ? "leads" : "customers")
      .select(subject.kind === "lead" ? "id, name, email" : "id, name, email, lifecycle_stage")
      .eq("id", subject.id).eq("business_id", businessId).maybeSingle(),
    tbl(sb, "businesses").select("name, email, slug").eq("id", businessId).single(),
  ]);

  if (!form) return { ok: false, error: "Form not found" };
  if (!person) return { ok: false, error: subject.kind === "lead" ? "Lead not found" : "Customer not found" };
  // A draft form 404s at /f/<slug>; report that before classification so the
  // operator gets the most immediate actionable error.
  if (form.status !== "published") {
    return { ok: false, error: `“${form.name}” isn't published yet — publish it, then send.` };
  }
  try {
    assertFormMayBeSent({
      purpose: form.purpose as FormPurpose,
      recipient: subject.kind,
      isPaidCustomer: subject.kind === "customer" && person.lifecycle_stage === "client",
      hasSecureFields: Array.isArray(form.schema) && form.schema.some((field: { type?: string }) => field?.type === "secure"),
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "This form cannot be sent" };
  }
  const token = "inv_" + randomBytes(24).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data: inviteId, error: issueError } = await sb.rpc("issue_public_form_invite", {
    p_business_id: businessId,
    p_form_id: formId,
    p_lead_id: subject.kind === "lead" ? subject.id : null,
    p_customer_id: subject.kind === "customer" ? subject.id : null,
    p_token_hash: tokenHash,
    p_expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
    p_actor_id: opts.createdBy ?? null,
  });
  if (issueError || !inviteId) return { ok: false, error: issueError?.message ?? "Could not issue form invite" };

  const url = inviteUrl(form.slug, token);

  if (opts.email === false) return { ok: true, invite_id: inviteId, url, emailed: false };
  if (!person.email) {
    // Still a success: the invite exists and the link is usable. The caller
    // shows it for copying rather than reporting a failure over a missing
    // email address they may not need.
    return { ok: true, invite_id: inviteId, url, emailed: false };
  }

  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;background:#f6f6f4;padding:24px;color:#111">
    <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;border:1px solid #e5e3d9;padding:28px">
      <p style="font-size:13px;color:#666;margin:0 0 4px">${biz?.name ?? "Your provider"}</p>
      <h1 style="font-size:20px;margin:0 0 12px">${form.name}</h1>
      <p style="font-size:14px;line-height:1.6;color:#333">Hi ${person.name ?? "there"}, could you fill this in for us? It only takes a moment.</p>
      <p style="margin:24px 0"><a href="${url}" style="background:#2f6f73;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:14px;font-weight:600">Open the form</a></p>
      <p style="font-size:12px;color:#888">Or paste this link into your browser:<br>${url}</p>
    </div></body></html>`;

  await sendEmail({
    to: person.email,
    subject: `${biz?.name ?? "A quick form"}: ${form.name}`,
    html,
    from: buildBusinessFrom({ name: biz?.name ?? "Kirei", slug: biz?.slug, localPart: "forms" }),
    replyTo: biz?.email ?? undefined,
    tags: { business_id: businessId, doc_type: "custom", doc_id: inviteId },
  });

  await tbl(sb, "public_form_invites")
    .update({ sent_at: new Date().toISOString() }).eq("id", inviteId);

  return { ok: true, invite_id: inviteId, url, emailed: true };
}
