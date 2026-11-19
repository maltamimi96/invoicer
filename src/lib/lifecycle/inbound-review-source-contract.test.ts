// Static contract checks only: these do not execute PostgreSQL or prove races.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const sql = readFileSync("supabase/migrations/20261002010000_inbound_review_reads.sql", "utf8");
describe("inbound review SQL/source safety contract (not runtime)", () => {
  it("separates session and service identities and locks current authority", () => {
    expect(sql).toContain("auth.role() IS DISTINCT FROM 'authenticated'");
    expect(sql).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(sql).toContain("p_business_id, auth.uid()");
    expect(sql).toContain("k.user_id = p_actor_id FOR SHARE");
    expect(sql).toContain("bm.status = 'active' AND bm.role = 'admin' FOR SHARE");
    expect(sql).toContain("v_key.expires_at <= pg_catalog.clock_timestamp()");
    expect(sql).toContain("array_ndims(v_key.scopes) IS DISTINCT FROM 1");
    expect(sql).toContain("array_position(v_key.scopes, NULL) IS NOT NULL");
  });
  it("revokes private helpers from all callers and grants only the correct wrapper", () => {
    for (const helper of ["authorize_inbound_review_reader_v1(UUID, UUID)", "project_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${helper} FROM PUBLIC, anon, authenticated, service_role`);
    }
    expect(sql.match(/SET search_path = pg_catalog, pg_temp/g)).toHaveLength(4);
    expect(sql.match(/OWNER TO postgres/g)).toHaveLength(4);
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.read_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) TO authenticated");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.read_api_key_inbound_reviews_v1(UUID, UUID, UUID, UUID, INTEGER, JSONB) TO service_role");
  });
  it("uses fixed open types, left joins, null/poison-safe UUID checks and exact tenant relation", () => {
    expect(sql).toContain("r.business_id = p_business_id AND r.status = 'open'");
    expect(sql).toContain("LEFT JOIN public.lifecycle_inbound_events");
    expect(sql).toContain("pg_catalog.jsonb_typeof(q.details->'inbound_event_id') = 'string'");
    expect(sql).toContain("THEN (q.details->>'inbound_event_id')::UUID ELSE NULL END");
    expect(sql).toContain("q.review_type = 'inbound_event_conflict' OR i.review_id = q.id");
    expect(sql).toContain("c.id = i.source_connection_id AND c.business_id = p_business_id");
    expect(sql).not.toMatch(/INSERT INTO|UPDATE public|DELETE FROM/i);
    expect(sql).not.toContain("normalized_summary"); expect(sql).not.toContain("campaign_");
  });
  it("bounds page/cursor and preserves timestamp precision", () => {
    expect(sql).toContain("p_limit > 50"); expect(sql).toContain("p_limit + 1");
    expect(sql).toContain("pg_catalog.octet_length(p_cursor::TEXT) > 512");
    expect(sql).toContain("(r.created_at, r.id) < (v_at, v_id)");
    expect(sql).toContain('HH24:MI:SS.US');
  });
  it("keeps original evidence shrinkable and wrapping at phone widths (source contract, not browser proof)", () => {
    const list = readFileSync("src/app/(dashboard)/inbound-reviews/page.tsx", "utf8");
    const detail = readFileSync("src/app/(dashboard)/inbound-reviews/[id]/page.tsx", "utf8");
    expect(list).toContain("INBOUND_REVIEW_WEB_NOTICE");
    expect(readFileSync("src/lib/lifecycle/inbound-review-reads.ts", "utf8")).toContain("Owners and admins can resolve incomplete-identity reviews. Conflicts remain read-only.");
    expect(detail).toContain('<dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">');
    expect(detail).toContain('<div key={field} className="min-w-0">');
    expect(detail).toContain('<dd className="whitespace-pre-wrap break-words">{value ?? "Not supplied"}</dd>');
    expect(detail).toContain('sentry-block ph-no-capture');
    expect(detail).toContain('data-private data-sentry-mask');
    expect(detail).not.toMatch(/truncate|overflow-hidden|line-clamp|dangerouslySetInnerHTML/);
  });
  it("wraps every MCP method privately, and existing middleware/SW exclude private persistence", () => {
    const route = readFileSync("src/app/api/mcp/route.ts", "utf8");
    for (const method of ["GET", "POST", "DELETE"]) expect(route).toContain(`export const ${method} = privateMcpHandler(`);
    expect(readFileSync("src/lib/supabase/middleware.ts", "utf8")).toContain("return markPrivateNoStore(supabaseResponse)");
    expect(readFileSync("public/sw.js", "utf8")).toContain('if (request.mode === "navigate")');
    const detail = readFileSync("src/app/(dashboard)/inbound-reviews/[id]/page.tsx", "utf8");
    expect(detail).toContain('sentry-block ph-no-capture'); expect(detail).not.toContain("dangerouslySetInnerHTML");
  });
});
