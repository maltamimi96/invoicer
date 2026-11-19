import { describe, expect, it } from "vitest";
import { normalizeContactInput } from "./input";

describe("shared contact input", () => {
  it("normalizes valid optional contact fields", () => {
    expect(normalizeContactInput({
      email: "  Sam+Roof@Example.Test ",
      phone: "+61 (455) 502-000",
    })).toEqual({ email: "sam+roof@example.test", phone: "+61455502000" });
  });

  it("preserves omission and explicit clearing", () => {
    expect(normalizeContactInput({})).toEqual({ email: undefined, phone: undefined });
    expect(normalizeContactInput({ email: " ", phone: null })).toEqual({ email: null, phone: null });
  });

  it.each([
    [{ email: "not-an-email" }, "email"],
    [{ phone: "not-a-phone" }, "phone"],
  ])("rejects malformed supplied contacts before callers can write %#", (input, field) => {
    expect(() => normalizeContactInput(input)).toThrow(new RegExp(field, "i"));
  });
});
