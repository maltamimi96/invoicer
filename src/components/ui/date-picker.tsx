"use client";

import * as React from "react";
import {
  DatePicker as AriaDatePicker,
  DateRangePicker as AriaDateRangePicker,
  Group, DateInput, DateSegment, Button as AriaButton, Popover, Dialog,
  Calendar, CalendarGrid, CalendarGridHeader, CalendarHeaderCell, CalendarGridBody, CalendarCell,
  Heading, RangeCalendar,
} from "react-aria-components";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { dateTimeGroup, dateTimeSegment, dateTimeButton } from "./date-time-field-styles";

const popoverCls =
  "z-50 max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl outline-none";

const cellCls =
  "flex size-9 cursor-pointer select-none items-center justify-center rounded-lg text-sm outline-none transition-colors " +
  "data-[outside-month]:text-muted-foreground/40 " +
  "data-[hovered]:bg-muted " +
  "data-[selected]:bg-foreground data-[selected]:text-background data-[selected]:font-medium " +
  "data-[unavailable]:text-muted-foreground/40 data-[unavailable]:line-through data-[unavailable]:cursor-default " +
  "data-[disabled]:text-muted-foreground/40 data-[disabled]:cursor-default " +
  "data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring " +
  "[&[data-today]:not([data-selected])]:bg-accent [&[data-today]:not([data-selected])]:font-semibold";

/** yyyy-MM-dd → CalendarDate (null when empty/invalid). */
function toCalendarDate(value: string): CalendarDate | null {
  if (!value) return null;
  try { return parseDate(value); } catch { return null; }
}

function CalendarHead() {
  return (
    <header className="mb-2 flex items-center justify-between gap-2">
      <AriaButton slot="previous" className={dateTimeButton} aria-label="Previous month">
        <ChevronLeft className="h-4 w-4" />
      </AriaButton>
      <Heading className="text-sm font-semibold" />
      <AriaButton slot="next" className={dateTimeButton} aria-label="Next month">
        <ChevronRight className="h-4 w-4" />
      </AriaButton>
    </header>
  );
}

function Grid() {
  return (
    <CalendarGrid className="border-collapse">
      <CalendarGridHeader>
        {(day) => (
          <CalendarHeaderCell className="h-8 w-9 text-[11px] font-medium uppercase text-muted-foreground">
            {day}
          </CalendarHeaderCell>
        )}
      </CalendarGridHeader>
      <CalendarGridBody>
        {(date) => <CalendarCell date={date} className={cellCls} />}
      </CalendarGridBody>
    </CalendarGrid>
  );
}

export interface DatePickerProps {
  /** yyyy-MM-dd (empty string = none). */
  value: string;
  onChange: (value: string) => void;
  id?: string;
  labelId?: string;
  disabled?: boolean;
  className?: string;
  /** Show a clear (×) button when a date is set. */
  clearable?: boolean;
  /** Earliest / latest selectable day, as yyyy-MM-dd. */
  minValue?: string;
  maxValue?: string;
}

/**
 * Date field built on React Aria Components: type straight into the
 * day/month/year segments or pick from the calendar. Fully keyboard-accessible
 * and identical in every browser. Value in/out stays the `yyyy-MM-dd` string
 * the app uses, so it drops in where `<input type="date">` was.
 */
export function DatePicker({ value, onChange, id, labelId, disabled, className, clearable, minValue, maxValue }: DatePickerProps) {
  return (
    <AriaDatePicker
      aria-label={labelId ? undefined : "Date"}
      aria-labelledby={labelId}
      value={toCalendarDate(value)}
      onChange={(d) => onChange(d ? d.toString() : "")}
      isDisabled={disabled}
      minValue={toCalendarDate(minValue ?? "") ?? undefined}
      maxValue={toCalendarDate(maxValue ?? "") ?? undefined}
      className={cn("w-full", className)}
      shouldCloseOnSelect
      granularity="day"
    >
      <Group className={dateTimeGroup} id={id}>
        <DateInput className="flex min-w-0 flex-1 items-center">
          {(segment) => <DateSegment segment={segment} className={dateTimeSegment} />}
        </DateInput>
        {clearable && value && (
          <button
            type="button"
            aria-label="Clear date"
            disabled={disabled}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={() => onChange("")}
            className={dateTimeButton}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
        <AriaButton className={dateTimeButton} aria-label="Open calendar">
          <CalendarDays aria-hidden="true" className="size-4" />
        </AriaButton>
      </Group>
      <Popover className={popoverCls} placement="bottom start" offset={6}>
        <Dialog className="outline-none">
          <Calendar>
            <CalendarHead />
            <Grid />
          </Calendar>
        </Dialog>
      </Popover>
    </AriaDatePicker>
  );
}

export interface DateRangePickerProps {
  start: string;
  end: string;
  onChange: (range: { start: string; end: string }) => void;
  disabled?: boolean;
  className?: string;
}

/** Date-range field (segmented start + end) with a range calendar. */
export function DateRangePicker({ start, end, onChange, disabled, className }: DateRangePickerProps) {
  const s = toCalendarDate(start), e = toCalendarDate(end);
  return (
    <AriaDateRangePicker
      aria-label="Date range"
      value={s && e ? { start: s, end: e } : null}
      onChange={(r) => onChange({ start: r?.start?.toString() ?? "", end: r?.end?.toString() ?? "" })}
      isDisabled={disabled}
      className={cn("w-full", className)}
    >
      <Group className={cn(dateTimeGroup, "flex-wrap")}>
        <DateInput slot="start" className="flex items-center">
          {(segment) => <DateSegment segment={segment} className={dateTimeSegment} />}
        </DateInput>
        <span className="px-1 text-muted-foreground">–</span>
        <DateInput slot="end" className="flex items-center">
          {(segment) => <DateSegment segment={segment} className={dateTimeSegment} />}
        </DateInput>
        <AriaButton className={dateTimeButton} aria-label="Open calendar">
          <CalendarDays aria-hidden="true" className="size-4" />
        </AriaButton>
      </Group>
      <Popover className={popoverCls} placement="bottom start" offset={6}>
        <Dialog className="outline-none">
          <RangeCalendar>
            <CalendarHead />
            <Grid />
          </RangeCalendar>
        </Dialog>
      </Popover>
    </AriaDateRangePicker>
  );
}
