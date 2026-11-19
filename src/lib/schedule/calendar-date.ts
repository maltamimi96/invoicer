/** Calendar dates are labels, not local-midnight timestamps. UTC is used only
 * for arithmetic on labels, never to serialize local midnight. */
export function parseCalendarDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function localCalendarToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function addCalendarDays(value: string, days: number): string {
  const date = parseCalendarDate(value);
  if (!date || !Number.isInteger(days)) throw new Error("Invalid calendar date");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function calendarWeekBounds(value?: unknown, now = new Date()) {
  const date = parseCalendarDate(value) ?? parseCalendarDate(localCalendarToday(now))!;
  const label = date.toISOString().slice(0, 10);
  const start = addCalendarDays(label, -(date.getUTCDay() === 0 ? 6 : date.getUTCDay() - 1));
  return { start, end: addCalendarDays(start, 6) };
}

export function calendarWeekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addCalendarDays(start, index));
}

export function formatCalendarWeekRange(start: string, end: string): string {
  const s = parseCalendarDate(start);
  const e = parseCalendarDate(end);
  if (!s || !e) throw new Error("Invalid calendar date");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (s.getUTCFullYear() !== e.getUTCFullYear()) {
    return `${months[s.getUTCMonth()]} ${s.getUTCDate()}, ${s.getUTCFullYear()} – ${months[e.getUTCMonth()]} ${e.getUTCDate()}, ${e.getUTCFullYear()}`;
  }
  if (s.getUTCMonth() === e.getUTCMonth()) return `${months[s.getUTCMonth()]} ${s.getUTCDate()} – ${e.getUTCDate()}, ${s.getUTCFullYear()}`;
  return `${months[s.getUTCMonth()]} ${s.getUTCDate()} – ${months[e.getUTCMonth()]} ${e.getUTCDate()}, ${s.getUTCFullYear()}`;
}
