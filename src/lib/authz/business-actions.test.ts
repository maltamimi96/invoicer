import { describe, expect, it } from "vitest";
import { roleAllowsBusinessAction } from "./business-actions";

describe("business action policy", () => {
  it.each(["owner", "admin", "editor"] as const)("allows %s sales writes", (role) => {
    expect(roleAllowsBusinessAction(role, "sales_write")).toBe(true);
  });

  it.each(["viewer", "worker"] as const)("denies %s sales writes", (role) => {
    expect(roleAllowsBusinessAction(role, "sales_write")).toBe(false);
  });

  it.each(["sensitive_money", "identity_conflict", "access_manage"] as const)(
    "reserves %s for owner/admin",
    (action) => {
      expect(roleAllowsBusinessAction("owner", action)).toBe(true);
      expect(roleAllowsBusinessAction("admin", action)).toBe(true);
      expect(roleAllowsBusinessAction("editor", action)).toBe(false);
      expect(roleAllowsBusinessAction("viewer", action)).toBe(false);
      expect(roleAllowsBusinessAction("worker", action)).toBe(false);
    },
  );

  it("preserves worker assigned-job capture without granting general reads", () => {
    expect(roleAllowsBusinessAction("worker", "assigned_job_capture")).toBe(true);
    expect(roleAllowsBusinessAction("worker", "read")).toBe(false);
  });
});
