/**
 * Prospect outreach (PR3). Sends a (merge-fielded) email to prospects, honoring
 * the suppression list, appending an unsubscribe link, and logging an activity.
 * Shared by the server actions and the MCP tools. Server-only.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function sendToProspects(_sb: any, _businessId: string, _userId: string, prospectIds: string[], _subject: string, _body: string): Promise<{ sent: number; skipped: number; failed: number }> {
  if (prospectIds.length === 0) return { sent: 0, skipped: 0, failed: 0 };
  throw new Error("One-off prospect sending is paused. Add prospects to a campaign so every delivery is claimed and rechecked before send.");
}
