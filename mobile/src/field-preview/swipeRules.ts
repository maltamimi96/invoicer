// Points, not pixels. A deliberate distance is required: velocity alone never
// runs a messaging action. Exported for synthetic tests and UI-thread use.
export const SWIPE_INTENT = 16;
export const SWIPE_VERTICAL_SLOP = 10;
export const SWIPE_COMMIT = 84;
export const SWIPE_HOLD_MS = 350;

export function swipeIntent(
  dx: number,
  dy: number,
  elapsed: number,
  right: boolean,
  left: boolean,
): "wait" | "fail" | "activate" {
  "worklet";
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(elapsed) ||
    elapsed >= SWIPE_HOLD_MS ||
    Math.abs(dy) > SWIPE_VERTICAL_SLOP
  )
    return "fail";
  if (Math.abs(dx) < SWIPE_INTENT) return "wait";
  if ((dx > 0 && !right) || (dx < 0 && !left)) return "fail";
  return Math.abs(dx) >= Math.abs(dy) * 2 ? "activate" : "wait";
}

export function swipeRelease(
  dx: number,
  dy: number,
  right: boolean,
  left: boolean,
): -1 | 0 | 1 {
  "worklet";
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    Math.abs(dx) < SWIPE_COMMIT ||
    Math.abs(dx) < Math.abs(dy) * 2
  )
    return 0;
  if (dx > 0 && right) return 1;
  if (dx < 0 && left) return -1;
  return 0;
}
