import { describe, expect, it } from "vitest";
import { requireScope } from "./api-auth";
import { assertScope } from "./mcp/context";
import { ALL_API_SCOPES, type ApiScope } from "@/types/database";

const concreteScopes = ALL_API_SCOPES
  .map(({ value }) => value)
  .filter((scope) => scope !== "admin");

describe("per-business REST API scope authorization", () => {
  it.each(concreteScopes)("admin grants %s consistently with MCP", (required) => {
    expect(requireScope(["admin"], required)).toBe(true);
    expect(() => assertScope({
      businessId: "synthetic-business",
      userId: "synthetic-user",
      scopes: ["admin"],
      sb: null,
    }, required)).not.toThrow();
  });

  it.each(concreteScopes)("an empty or unrelated scope list denies %s", (required) => {
    const unrelated: ApiScope = required === "leads:read" ? "customers:read" : "leads:read";
    expect(requireScope([], required)).toBe(false);
    expect(requireScope([unrelated], required)).toBe(false);
  });

  it("keeps explicit and mixed scope grants", () => {
    expect(requireScope(["leads:read"], "leads:read")).toBe(true);
    expect(requireScope(["leads:read"], "leads:write")).toBe(false);
    expect(requireScope(["admin", "leads:read"], "leads:write")).toBe(true);
  });

  it("preserves explicit matching when admin itself is required", () => {
    expect(requireScope(["admin"], "admin")).toBe(true);
    expect(requireScope(["leads:read", "leads:write"], "admin")).toBe(false);
    expect(requireScope([], "admin")).toBe(false);
  });

  it("does not mutate the stored scope array", () => {
    const scopes: ApiScope[] = ["admin"];
    requireScope(scopes, "leads:read");
    expect(scopes).toEqual(["admin"]);
  });
});
