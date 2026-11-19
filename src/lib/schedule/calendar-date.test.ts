import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { addCalendarDays, calendarWeekBounds, calendarWeekDays, formatCalendarWeekRange, localCalendarToday, parseCalendarDate } from "./calendar-date";

describe(`schedule date labels (${process.env.TZ ?? "system"})`, () => {
  it("keeps the demonstrated job on Wednesday in the same header and columns", () => {
    const { start, end } = calendarWeekBounds("2026-10-28");
    expect({ start, end }).toEqual({ start: "2026-10-26", end: "2026-11-01" });
    const days = calendarWeekDays(start);
    expect(days).toEqual(["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01"]);
    expect(parseCalendarDate(days[2])!.getUTCDay()).toBe(3);
    expect(days.at(-1)).toBe(end);
    expect(formatCalendarWeekRange(start, end)).toBe("Oct 26 – Nov 1, 2026");
  });
  it.each(["2026-10-04", "2026-04-05", "2026-03-08", "2026-11-01"])("does not lose a day across DST at %s", (date) => {
    expect(addCalendarDays(date, 0)).toBe(date);
    expect(addCalendarDays(addCalendarDays(date, 7), -7)).toBe(date);
    expect(new Set(calendarWeekDays(calendarWeekBounds(date).start)).size).toBe(7);
  });
  it("uses Monday through Sunday even for a Sunday query", () => {
    expect(calendarWeekBounds("2026-11-01")).toEqual({ start: "2026-10-26", end: "2026-11-01" });
  });
  it("handles leap days and month boundaries", () => {
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addCalendarDays("2028-02-29", 1)).toBe("2028-03-01");
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("shows both years across a year boundary", () => {
    expect(calendarWeekBounds("2027-01-01")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
    expect(formatCalendarWeekRange("2026-12-28", "2027-01-03")).toBe("Dec 28, 2026 – Jan 3, 2027");
    expect(formatCalendarWeekRange("2026-11-16", "2026-11-22")).toBe("Nov 16 – 22, 2026");
  });
  it.each([undefined, "", "garbage", "2026-02-29", "2026-04-31", "2026-13-01", "2026-1-01", "2026-10-28T12:00:00Z", ["2026-10-28", "2026-11-01"]])("falls back for malformed or impossible query %j", (value) => {
    const frozenLocal = new Date(2026, 10, 19, 0, 15);
    expect(parseCalendarDate(value)).toBeNull();
    expect(calendarWeekBounds(value, frozenLocal)).toEqual({ start: "2026-11-16", end: "2026-11-22" });
  });
  it("Today and new-job default use the current local calendar day near midnight", () => {
    expect(localCalendarToday(new Date(2026, 9, 26, 0, 15))).toBe("2026-10-26");
    expect(localCalendarToday(new Date(2026, 9, 26, 23, 55))).toBe("2026-10-26");
  });
  it("rejects invalid arithmetic instead of normalizing it", () => {
    expect(() => addCalendarDays("2026-02-30", 1)).toThrow("Invalid calendar date");
    expect(() => addCalendarDays("2026-10-26", 0.5)).toThrow("Invalid calendar date");
  });
  it.each([
    ["src/app/(dashboard)/schedule/page.tsx", "calendarWeekBounds(date)"],
    ["src/components/schedule/schedule-client.tsx", "calendarWeekBounds().start"],
    ["src/components/schedule/dispatch-board.tsx", "calendarWeekDays as weekDays"],
    ["src/components/schedule/job-modal.tsx", "localCalendarToday()"],
  ])("wires %s without local-midnight UTC serialization", (path, required) => {
    const source = readFileSync(path, "utf8");
    expect(source).toContain(required);
    expect(source).toContain("@/lib/schedule/calendar-date");
    expect(source).not.toContain("toISOString()");
  });
});
