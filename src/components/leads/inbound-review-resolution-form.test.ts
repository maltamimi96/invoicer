import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const form = readFileSync("src/components/leads/inbound-review-resolution-form.tsx", "utf8");
const page = readFileSync("src/app/(dashboard)/inbound-reviews/[id]/page.tsx", "utf8");

describe("inbound review resolution UI source contract", () => {
  it("keeps errors persistent and exposes bounded accessible controls", () => {
    expect(form).toContain('role="alert"');
    expect(form).toContain('aria-live="assertive"');
    expect(form).toContain('maxLength={200}');
    expect(form).toContain('maxLength={320}');
    expect(form).toContain('maxLength={32}');
    expect(form).toContain('grid-cols-1');
    expect(form).toContain('sm:grid-cols-2');
    expect(form).toContain('className="w-full sm:w-auto"');
    expect(form).not.toContain("overflow-x-auto");
    expect(form).toContain("sentry-block ph-no-capture");
    expect(form).toContain("data-private data-sentry-mask");
    expect(form).toContain("border-ok/40 bg-ok/15");
    expect(form).toContain("text-foreground");
    expect(form).not.toMatch(/bg-emerald-50|text-emerald-950/);
    expect(form).toContain('defaultValue={initial.name ?? ""}');
    expect(form).toContain('defaultValue={initial.email ?? ""}');
    expect(form).toContain('defaultValue={initial.phone ?? ""}');
    expect(form).not.toContain("event.currentTarget.reset");
    expect(form).not.toContain("router.refresh();\n      setResult");
    expect(form).toContain("} catch {");
    expect(form).toContain("Resolution unavailable. Please try again.");
  });

  it("shows a linked Lead on success and after a resolved-detail reload", () => {
    expect(form).toContain("View linked Lead");
    expect(form).toContain("router.refresh()");
    expect(page).toContain('review.status === "resolved"');
    expect(page).toContain("review.resolution.leadId");
    expect(page).toContain("View linked Lead");
  });

  it("renders the correction form only for open incomplete identity and keeps conflicts read-only", () => {
    expect(page).toContain('review.reviewType === "inbound_identity_incomplete"');
    expect(page).toContain('review.reviewType === "inbound_identity_incomplete" && review.evidenceAvailable');
    expect(page).toContain('review.reviewType !== "inbound_identity_incomplete"');
    expect(page).toContain("This conflict is read-only");
  });

  it("keeps original evidence separate from the correction and resolved Lead", () => {
    expect(page).toContain("Original submission");
    expect(page).toContain("Corrected identity");
    expect(page).toContain("review.original");
    expect(page).toContain("review.correction");
    expect(page).toContain("sentry-block ph-no-capture");
    expect(page).toContain("data-private data-sentry-mask");
    expect(page).toContain("border-ok/40 bg-ok/15");
    expect(page).toContain("text-foreground");
    expect(page).not.toMatch(/bg-emerald-50|text-emerald-950/);
  });
});

