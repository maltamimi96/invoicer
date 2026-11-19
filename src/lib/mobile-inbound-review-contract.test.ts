import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const mobileSource = (path: string) =>
  readFileSync(resolve(process.cwd(), "mobile", path), "utf8");

describe("mobile inbound review source contract", () => {
  it("delegates reads to the shared authenticated boundary and sanitizes errors", () => {
    const source = mobileSource("src/lib/inbound-reviews.ts");
    expect(source).toContain('from "../../../src/lib/lifecycle/inbound-review-reads"');
    expect(source).toContain("listInboundReviews(supabase, businessId, options)");
    expect(source).toContain("getInboundReview(supabase, businessId, reviewId)");
    expect(source.match(/throw new Error\("Review unavailable"\)/g)).toHaveLength(4);
    expect(source).not.toContain('.from("lifecycle_review_queue")');
  });

  it("keeps list and detail owner/admin-only and clears private state on lifecycle changes", () => {
    for (const path of ["app/inbound-reviews/index.tsx", "app/inbound-reviews/[id].tsx"]) {
      const source = mobileSource(path);
      expect(source).toContain('role === "owner" || role === "admin"');
      expect(source).toContain("requestVersion.current += 1");
      expect(source).toContain('AppState.addEventListener("change"');
      expect(source).toContain("authUserIdRef.current !== nextUserId");
      expect(source).toContain("currentIdentityRef.current !== requestIdentity");
      expect(source).toMatch(/bound(?:Page|Review)\?\.identity === currentIdentity/);
      expect(source).toContain(".catch(() => {");
      expect(source.match(/readVersion !== authVersion\.current/g)).toHaveLength(2);
      expect(source).toContain("setAuthUserId(null)");
      expect(source).toContain("setAuthResolved(true)");
      expect(source).not.toContain("AsyncStorage");
      expect(source).not.toContain("Linking");
      expect(source).not.toContain("console.");
    }
  });

  it("keeps the shared pure lifecycle module visible without broadening dependency resolution", () => {
    const metro = mobileSource("metro.config.js");
    expect(metro).toContain('path.resolve(__dirname, "../src/lib/lifecycle")');
    expect(metro).toContain('path.resolve(__dirname, "node_modules")');
  });

  it("renders only the read-only queue and original evidence messaging", () => {
    const list = mobileSource("app/inbound-reviews/index.tsx");
    const detail = mobileSource("app/inbound-reviews/[id].tsx");
    expect(list).toContain("This mobile screen is read-only. Use the web app to resolve incomplete-identity reviews; conflicts remain read-only.");
    expect(detail).toContain("This mobile screen is read-only. Use the web app to resolve incomplete-identity reviews; conflicts remain read-only.");
    expect(detail).toContain("Only original submission is available; changed submission was not retained.");
    expect(list).toContain("Queued {formatQueuedAt(item.createdAt)}");
    expect(detail).toContain('<Field label="Queued" value={formatQueuedAt(review.createdAt)} />');
    expect(detail).toContain('value={review.sourceNamespace ?? "Not provided"}');
    for (const action of ["Resolve", "Dismiss", "Merge", "Retry", "Create lead", "Contact"]) {
      const renderedAction = new RegExp(`(?:>|["'])\\s*${action}\\s*(?:<|["'])`);
      expect(list).not.toMatch(renderedAction);
      expect(detail).not.toMatch(renderedAction);
    }
    for (const source of [list, detail]) {
      expect(source).not.toContain(".rpc(");
      expect(source).not.toContain(".insert(");
      expect(source).not.toContain(".update(");
      expect(source).not.toContain(".delete(");
    }
  });

  it("shows the queue entry only to owners and admins", () => {
    const leads = mobileSource("app/leads/index.tsx");
    expect(leads).toContain('(role === "owner" || role === "admin")');
    expect(leads).toContain('router.push("/inbound-reviews" as never)');
  });

  it("labels back icon controls for assistive technology", () => {
    for (const path of ["app/inbound-reviews/index.tsx", "app/inbound-reviews/[id].tsx"]) {
      const source = mobileSource(path);
      expect(source).toContain('accessibilityRole="button" accessibilityLabel="Go back"');
    }
  });
});
