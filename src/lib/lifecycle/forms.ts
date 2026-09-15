export type FormPurpose = "unclassified" | "qualification" | "customer_onboarding";
export type FormRecipientKind = "lead" | "customer";

/** Server-side policy shared by both form-template systems. */
export function assertFormMayBeSent(input: {
  purpose: FormPurpose;
  recipient: FormRecipientKind;
  isPaidCustomer: boolean;
  hasSecureFields?: boolean;
}): void {
  if (input.hasSecureFields && input.purpose !== "customer_onboarding") {
    throw new Error("Forms with secure fields must be classified as customer onboarding");
  }
  if (input.purpose === "unclassified" && !(input.recipient === "customer" && input.isPaidCustomer)) {
    throw new Error("This form must be classified before it can be sent");
  }
  if (input.recipient === "lead" && input.purpose !== "qualification") {
    throw new Error("Only qualification forms can be sent to an unpaid lead");
  }
  if (input.purpose === "customer_onboarding" && !input.isPaidCustomer) {
    throw new Error("Customer onboarding forms require a successful payment first");
  }
}
