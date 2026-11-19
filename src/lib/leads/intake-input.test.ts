import { describe, expect, it } from "vitest";
import { LeadIntakeInputError, parseLeadIntakeInput } from "./intake-input";

describe("lead intake input", () => {
  it("preserves valid strings and normalizes null or blank optional values", () => {
    expect(parseLeadIntakeInput({
      name: " Sam ", email: null, phone: "", suburb: "   ", notes: "Call first",
    }, { defaultSource: "landing-page", restSourceCompatibility: true })).toEqual({
      name: " Sam ", email: null, phone: null, suburb: null, service: null,
      propertyType: null, timing: null, notes: "Call first", source: "landing-page",
      utmSource: null, utmMedium: null, utmCampaign: null,
    });
  });

  it("preserves the REST compatibility mapping for an unknown source", () => {
    expect(parseLeadIntakeInput({ name: "Sam", source: "hipages" }, {
      defaultSource: "landing-page", restSourceCompatibility: true,
    })).toMatchObject({ source: "landing-page", utmSource: "hipages" });
  });

  it("normalizes valid REST/MCP contacts and rejects malformed supplied values", () => {
    expect(parseLeadIntakeInput({
      name: "Sam", email: " Sam+Roof@Example.Test ", phone: "+61 (455) 502-000",
    }, { defaultSource: "manual" })).toMatchObject({
      email: "sam+roof@example.test", phone: "+61455502000",
    });
    expect(() => parseLeadIntakeInput({ name: "Sam", email: "not-an-email" }, { defaultSource: "manual" }))
      .toThrow(LeadIntakeInputError);
    expect(() => parseLeadIntakeInput({ name: "Sam", phone: "not-a-phone" }, { defaultSource: "manual" }))
      .toThrow(LeadIntakeInputError);
  });

  it.each([
    [null, "Request body"],
    [[], "Request body"],
    [{ name: ["Sam"] }, "name must be a string"],
    [{ name: "Sam", phone: ["0400"] }, "phone must be a string"],
    [{ name: "Sam", email: 42 }, "email must be a string"],
    [{ name: "Sam", source: { value: "web" } }, "source must be a string"],
  ])("rejects malformed runtime input %#", (input, message) => {
    expect(() => parseLeadIntakeInput(input, { defaultSource: "manual" }))
      .toThrow(new RegExp(message));
  });

  it.each([
    [{ name: "x".repeat(201) }, "name is too long"],
    [{ name: "Sam", source: "x".repeat(101) }, "source is too long"],
    [{ name: "Sam", notes: "x".repeat(10_001) }, "notes is too long"],
    [{ name: "Sam", ignored: "x".repeat(33_000) }, "Request body is too large"],
  ])("rejects bounded strings and bodies %#", (input, message) => {
    expect(() => parseLeadIntakeInput(input, { defaultSource: "manual" })).toThrow(message);
  });

  it("uses a dedicated validation error type", () => {
    expect(() => parseLeadIntakeInput({ name: "" }, { defaultSource: "manual" }))
      .toThrow(LeadIntakeInputError);
  });
});
