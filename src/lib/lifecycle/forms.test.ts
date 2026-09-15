import { describe, expect, it } from "vitest";

import { assertFormMayBeSent } from "./forms";

describe("form purpose lifecycle policy", () => {
  it("allows a qualification form for an unpaid lead", () => {
    expect(() => assertFormMayBeSent({
      purpose: "qualification",
      recipient: "lead",
      isPaidCustomer: false,
    })).not.toThrow();
  });

  it("fails closed when an unclassified form is sent to a lead", () => {
    expect(() => assertFormMayBeSent({
      purpose: "unclassified",
      recipient: "lead",
      isPaidCustomer: false,
    })).toThrow(/classified before it can be sent/i);
  });

  it("preserves the migration compatibility exception for an already-paid customer", () => {
    expect(() => assertFormMayBeSent({
      purpose: "unclassified",
      recipient: "customer",
      isPaidCustomer: true,
    })).not.toThrow();
  });

  it.each([
    { recipient: "lead" as const, isPaidCustomer: false },
    { recipient: "customer" as const, isPaidCustomer: false },
  ])("rejects customer onboarding before payment ($recipient)", (subject) => {
    expect(() => assertFormMayBeSent({
      purpose: "customer_onboarding",
      ...subject,
    })).toThrow(/successful payment first|only qualification forms/i);
  });

  it("allows customer onboarding only for a paid Customer", () => {
    expect(() => assertFormMayBeSent({
      purpose: "customer_onboarding",
      recipient: "customer",
      isPaidCustomer: true,
    })).not.toThrow();
  });

  it("does not let a client label a secure form as qualification", () => {
    expect(() => assertFormMayBeSent({
      purpose: "qualification",
      recipient: "lead",
      isPaidCustomer: false,
      hasSecureFields: true,
    })).toThrow(/secure fields must be classified as customer onboarding/i);
  });
});
