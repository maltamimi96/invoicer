import { describe, expect, it } from "vitest";
import { assistantScopesForRole } from "./scopes";
import { assistantRoleMayInvokeTool } from "./tool-policy";
import { expandApiScopes } from "@/types/database";
describe("private review capability does not expand cookie assistant access", () => {
  it.each(["editor", "viewer"] as const)("never auto-grants private review scope to %s", role => {
    expect(assistantScopesForRole(role)).not.toContain("inbound_reviews:read");
    expect(assistantScopesForRole(role)).not.toContain("inbound_reviews:write");
  });
  it.each(["owner", "admin", "editor", "viewer", "worker"] as const)("intentionally refuses key-only queue tools in %s cookie context", role => {
    expect(assistantRoleMayInvokeTool(role, "list_inbound_reviews")).toBe(false);
    expect(assistantRoleMayInvokeTool(role, "get_inbound_review")).toBe(false);
    expect(assistantRoleMayInvokeTool(role, "resolve_inbound_identity_incomplete")).toBe(false);
  });
  it("retains the dedicated API admin wildcard independently of cookie policy", () => {
    expect(expandApiScopes(["admin"])).toContain("inbound_reviews:read");
    expect(expandApiScopes(["admin"])).toContain("inbound_reviews:write");
  });
});
