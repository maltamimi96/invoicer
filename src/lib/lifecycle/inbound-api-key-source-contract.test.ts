import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("../../../supabase/migrations/20260925020000_api_key_inbound_bindings.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../../app/api/mcp/route.ts", import.meta.url), "utf8");

describe("dormant API-key intake SQL/source contract (not runtime proof)", () => {
  it("adds composite tenant references and remains unseeded/default-disabled", () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX business_api_keys_id_business_uidx\s+ON public\.business_api_keys \(id, business_id\)/);
    expect(sql).toMatch(/enabled BOOLEAN NOT NULL DEFAULT false/);
    expect(sql).toMatch(/FOREIGN KEY \(api_key_id, business_id\)\s+REFERENCES public\.business_api_keys \(id, business_id\)/);
    expect(sql).toMatch(/FOREIGN KEY \(source_connection_id, business_id\)\s+REFERENCES public\.lifecycle_source_connections \(id, business_id\)/);
    expect(sql).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|CREATE POLICY/i);
  });
  it("makes binding identity immutable and exposes no configuration write grant", () => {
    for (const field of ["api_key_id", "business_id", "source_connection_id", "created_at"]) {
      expect(sql).toContain(`NEW.${field} IS DISTINCT FROM OLD.${field}`);
    }
    expect(sql).toContain("ALTER TABLE public.lifecycle_api_key_source_bindings ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON public.lifecycle_api_key_source_bindings FROM PUBLIC, anon, authenticated, service_role");
    expect(sql).toContain("GRANT SELECT ON public.lifecycle_api_key_source_bindings TO service_role");
    expect(sql).not.toMatch(/GRANT (?:ALL|INSERT|UPDATE|DELETE)/);
  });
  it("requires controlled ownership, pinned search path and service-only wrapper execution", () => {
    expect(sql).toContain("SECURITY DEFINER\nSET search_path = pg_catalog, pg_temp");
    expect(sql).toMatch(/ALTER FUNCTION public\.record_api_key_inbound_enquiry_v1\([\s\S]+?\) OWNER TO postgres/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.record_api_key_inbound_enquiry_v1\([\s\S]+?\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.record_api_key_inbound_enquiry_v1\([\s\S]+?\) TO service_role/);
  });
  it("locks key, binding, connection, business and membership in deterministic order", () => {
    const tables = ["public.business_api_keys k", "public.lifecycle_api_key_source_bindings b", "public.lifecycle_source_connections c", "public.businesses b", "public.business_members bm"];
    const positions = tables.map(table => sql.indexOf("FROM " + table));
    expect(positions.every(p => p > 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(sql.match(/FOR SHARE/g)).toHaveLength(5);
    expect(sql.indexOf("v_key.expires_at <= pg_catalog.clock_timestamp()")).toBeGreaterThan(positions[4]);
  });
  it("rechecks current authority and never takes connection identity from a parameter", () => {
    for (const check of [
      "k.business_id = p_expected_business_id AND k.user_id = p_actor_id",
      "b.api_key_id = v_key.id AND b.business_id = v_key.business_id AND b.enabled",
      "c.business_id = v_key.business_id AND c.status = 'active'",
      "v_key.user_id IS DISTINCT FROM v_owner",
      "bm.business_id = v_key.business_id AND bm.user_id = v_key.user_id",
      "bm.status = 'active' AND bm.role IN ('admin', 'editor')",
      "v_key.revoked_at IS NOT NULL", "v_key.expires_at <= pg_catalog.clock_timestamp()",
      "COALESCE('leads:write' = ANY(v_key.scopes), false)", "COALESCE('admin' = ANY(v_key.scopes), false)",
    ]) expect(sql).toContain(check);
    expect(sql).not.toContain("p_source_connection_id");
    expect(sql).not.toContain("upsert_lead");
    expect(sql.match(/public\.record_inbound_enquiry_v1\(/g)).toHaveLength(1);
    expect(sql).toContain("v_connection.id, v_key.business_id, v_key.user_id");
    expect(sql).toContain("USING ERRCODE = '42501'");
  });
  it("propagates authenticated key identity only from the MCP route context", () => {
    expect(route).toContain("keyId: ctx.keyId");
    expect(route).not.toMatch(/keyId:\s*(?:args|body|params|req)\./);
  });
});
