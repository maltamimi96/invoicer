export const LEAD_WEBHOOK_CLAIM_LIMIT = 5;
export const LEAD_WEBHOOK_LEASE_SECONDS = 60;

export function leadWebhookWorkerEnabled(value?: string): boolean {
  return value === "true";
}

