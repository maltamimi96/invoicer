import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canEdit,
  canManageTeam,
  canCaptureJobData,
  type Role,
} from "../../mobile/src/lib/permissions";

const roles: Role[] = ["owner", "admin", "editor", "viewer", "worker"];

describe("mobile role boundaries", () => {
  it("allows ordinary sales writes only for owner, admin, and editor", () => {
    expect(roles.filter(canEdit)).toEqual(["owner", "admin", "editor"]);
  });

  it("allows money and access management only for owner and admin", () => {
    expect(roles.filter(canManageTeam)).toEqual(["owner", "admin"]);
  });

  it("preserves assigned-job capture for workers while viewers remain read-only", () => {
    expect(roles.filter(canCaptureJobData)).toEqual(["owner", "admin", "editor", "worker"]);
  });
});

describe("mobile handler permission contracts", () => {
  const source = (path: string) => readFileSync(resolve(process.cwd(), "mobile", path), "utf8");

  it("guards lead and quote writers and tenant-scopes the direct quote update", () => {
    expect(source("app/leads/new.tsx")).toContain("if (!canEdit(role))");
    expect(source("app/leads/[id].tsx").match(/if \(!canEdit\(role\)\)/g)).toHaveLength(2);
    expect(source("app/customers/new.tsx")).toContain("if (!canEdit(role))");
    expect(source("src/components/SmartFillButton.tsx")).toContain("if (!canEdit(role))");
    expect(source("app/quotes/new.tsx")).toContain("if (!canEdit(role))");
    expect(source("app/quotes/[id].tsx").match(/if \(!canEdit\(role\)\)/g)).toHaveLength(4);
    expect(source("app/quotes/[id].tsx")).toContain('.eq("id", quote.id).eq("business_id", active.id)');
  });

  it("uses the role-aware atomic quote-number command for mobile quote creation paths", () => {
    for (const path of ["app/leads/[id].tsx", "app/quotes/[id].tsx"]) {
      const contents = source(path);
      expect(contents).toContain('.rpc("next_quote_number", { p_business_id: active.id })');
      expect(contents).not.toContain('update({ quote_next_number:');
    }
  });

  it("guards payment and team handlers and tenant-scopes team update/delete", () => {
    expect(source("app/invoices/[id].tsx")).toContain("if (!canManageTeam(role))");
    const team = source("app/team/index.tsx");
    expect(team).toContain("if ((m.role === \"admin\" || r === \"admin\") && !isOwner(role))");
    expect(team).toContain('.delete().eq("id", m.id).eq("business_id", active.id)');
    expect(team).toContain('.update({ role: r }).eq("id", m.id).eq("business_id", active.id)');
    expect(team).toContain('if (role === "admin" && !isOwner(callerRole))');
  });
});
