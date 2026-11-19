import { describe, expect, it } from "vitest";
import { assertBusinessAction } from "./business-action-server";

function fakeDb(input: { ownerId?: string; role?: string; businessFound?: boolean; businessError?: boolean; memberError?: boolean }) {
  let writes = 0;
  const predicates: Array<[string, string, unknown]> = [];
  const db = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: (field: string, value: unknown) => {
          predicates.push([table, field, value]);
          return chain;
        },
        update: () => { writes++; return chain; },
        insert: () => { writes++; return chain; },
        delete: () => { writes++; return chain; },
        maybeSingle: async () => table === "businesses"
          ? { data: input.businessFound === false ? null : { user_id: input.ownerId }, error: input.businessError ? { message: "failed" } : null }
          : { data: input.role ? { role: input.role } : null, error: input.memberError ? { message: "failed" } : null },
      };
      return chain;
    },
  };
  return { db, predicates, writes: () => writes };
}

describe("business action server resolver", () => {
  it("resolves owner and every active membership role", async () => {
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner" }).db, "owner", "biz-a", "access_manage")).resolves.toBe("owner");
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner", role: "admin" }).db, "member", "biz-a", "access_manage")).resolves.toBe("admin");
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner", role: "editor" }).db, "member", "biz-a", "sales_write")).resolves.toBe("editor");
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner", role: "viewer" }).db, "member", "biz-a", "read")).resolves.toBe("viewer");
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner", role: "worker" }).db, "member", "biz-a", "assigned_job_capture")).resolves.toBe("worker");
  });

  it("allows an active editor sales writes and denies sensitive money before writes", async () => {
    const allowed = fakeDb({ ownerId: "owner", role: "editor" });
    await expect(assertBusinessAction(allowed.db, "editor-user", "biz-a", "sales_write")).resolves.toBe("editor");
    expect(allowed.writes()).toBe(0);

    const denied = fakeDb({ ownerId: "owner", role: "editor" });
    await expect(assertBusinessAction(denied.db, "editor-user", "biz-a", "sensitive_money")).rejects.toThrow("Forbidden");
    expect(denied.writes()).toBe(0);
  });

  it("uses the exact business and active-membership tenant predicates", async () => {
    const fake = fakeDb({ ownerId: "owner", role: "editor" });
    await expect(assertBusinessAction(fake.db, "editor-user", "biz-a", "sales_write")).resolves.toBe("editor");
    expect(fake.predicates).toEqual([
      ["businesses", "id", "biz-a"],
      ["business_members", "business_id", "biz-a"],
      ["business_members", "user_id", "editor-user"],
      ["business_members", "status", "active"],
    ]);
  });

  it("fails closed for inactive and cross-tenant identities without writes", async () => {
    const inactive = fakeDb({ ownerId: "owner" });
    await expect(assertBusinessAction(inactive.db, "former-member", "biz-a", "sales_write")).rejects.toThrow("Forbidden");
    expect(inactive.writes()).toBe(0);

    const crossTenant = fakeDb({ businessFound: false, role: "admin" });
    await expect(assertBusinessAction(crossTenant.db, "admin-b", "biz-a", "access_manage")).rejects.toThrow("Forbidden");
    expect(crossTenant.writes()).toBe(0);
  });

  it("fails closed on owner or membership lookup errors", async () => {
    await expect(assertBusinessAction(fakeDb({ businessError: true, role: "admin" }).db, "user", "biz-a", "sales_write")).rejects.toThrow("Forbidden");
    await expect(assertBusinessAction(fakeDb({ ownerId: "owner", memberError: true }).db, "user", "biz-a", "sales_write")).rejects.toThrow("Forbidden");
  });
});
