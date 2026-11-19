import { describe, expect, it } from "vitest";
import { pickAllowedFields } from "./allowed-fields";

describe("runtime update field policy", () => {
  it("picks allowed fields and drops undefined", () => {
    expect(pickAllowedFields({ name: "A", notes: undefined }, ["name", "notes"])).toEqual({ name: "A" });
  });

  it.each(["id", "business_id", "user_id", "customer_id", "lead_id"])("rejects smuggled %s", (field) => {
    expect(() => pickAllowedFields({ name: "A", [field]: "forged" }, ["name"])).toThrow(`Unsupported update field: ${field}`);
  });
});
