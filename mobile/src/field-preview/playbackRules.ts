export const playbackRates = [1, 1.5, 2] as const;
export function nextPlaybackRate(rate: number): number {
  const index = playbackRates.findIndex((value) => value === rate);
  return playbackRates[(index + 1) % playbackRates.length];
}
export function playbackSeconds(value: number, duration: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(duration) || duration <= 0)
    return 0;
  return Math.max(0, Math.min(duration, value));
}
export function seekFromTouch(
  x: number,
  width: number,
  duration: number,
): number {
  return Number.isFinite(width) && width > 0
    ? playbackSeconds((x / width) * duration, duration)
    : 0;
}
