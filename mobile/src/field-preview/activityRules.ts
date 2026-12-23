export type Receipt = {
  id: string;
  total: number;
  delivered: number;
  seen: number;
};
export type Activity = {
  typing: string[];
  receipts: Receipt[];
  latest_id: string | null;
};
export type ActivityRequest = {
  mine: string[];
  delivered: string[];
  seen: string[];
  typing: boolean | null;
};

export function receiptLabel(row?: Receipt) {
  if (
    !row ||
    row.total < 1 ||
    ![row.total, row.delivered, row.seen].every(Number.isSafeInteger) ||
    row.delivered > row.total ||
    row.seen > row.delivered ||
    row.seen < 0
  )
    return "Sent";
  if (row.seen === row.total) return "Seen";
  if (row.seen) return `Seen by ${row.seen} of ${row.total}`;
  if (row.delivered === row.total) return "Delivered";
  if (row.delivered) return `Delivered to ${row.delivered} of ${row.total}`;
  return "Sent";
}
// Never infer a group-wide tick from a partial or malformed acknowledgement.
export function receiptTicks(row?: Receipt) {
  const label = receiptLabel(row);
  if (label === "Seen") return "read";
  if (label !== "Sent" && row && row.delivered === row.total)
    return "delivered";
  return "sent";
}

export function typingLabel(ids: string[]) {
  return ids.length ? "Typing…" : "";
}
export function inView(
  top: number,
  height: number,
  offset: number,
  viewport: number,
) {
  if (
    ![top, height, offset, viewport].every(Number.isFinite) ||
    height <= 0 ||
    viewport <= 0
  )
    return false;
  const intersection =
    Math.min(top + height, offset + viewport) - Math.max(top, offset);
  return intersection >= 0.6 * Math.min(height, viewport);
}
