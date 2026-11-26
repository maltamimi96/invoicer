"use client";

import * as React from "react";
import { TimeField, DateInput, DateSegment, Group } from "react-aria-components";
import { parseTime, type Time } from "@internationalized/date";
import { Clock, X } from "@/components/ui/icons";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "@/lib/utils";
import { dateTimeGroup, dateTimeSegment, dateTimeButton } from "./date-time-field-styles";

/** "HH:mm" (or "HH:mm:ss") → Time; null when empty/invalid. */
function toTime(value: string): Time | null {
  if (!value) return null;
  try { return parseTime(value.length === 5 ? value : value.slice(0, 5)); } catch { return null; }
}

/** Time → "HH:mm". */
function fromTime(t: Time | null): string {
  if (!t) return "";
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

export interface TimePickerProps {
  /** 24h "HH:mm" (empty = none). */
  value: string;
  onChange: (value: string) => void;
  id?: string;
  labelId?: string;
  disabled?: boolean;
  className?: string;
  clearable?: boolean;
}

const hours = Array.from({ length: 12 }, (_, index) => index + 1);
const minutes = Array.from({ length: 60 }, (_, index) => index);

const pickerSelect =
  "h-11 w-full rounded-lg border border-foreground/20 bg-background px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function TimePicker({ value, onChange, id, labelId, disabled, className, clearable }: TimePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [hour, setHour] = React.useState(9);
  const [minute, setMinute] = React.useState(0);
  const [period, setPeriod] = React.useState("AM");
  const selectedTime = toTime(value);

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      const hour24 = selectedTime?.hour ?? 9;
      setHour(hour24 % 12 || 12);
      setMinute(selectedTime?.minute ?? 0);
      setPeriod(hour24 >= 12 ? "PM" : "AM");
    }
    setOpen(nextOpen);
  }

  function applyTime() {
    const hour24 = hour % 12 + (period === "PM" ? 12 : 0);
    onChange(`${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
    setOpen(false);
  }

  return (
    <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
      <TimeField
        aria-label={labelId ? undefined : "Time"}
        aria-labelledby={labelId}
        value={selectedTime}
        onChange={(t) => onChange(fromTime(t))}
        isDisabled={disabled}
        className={cn("w-full", className)}
        hourCycle={12}
      >
        <Group className={dateTimeGroup} id={id}>
          <DateInput className="flex min-w-0 flex-1 items-center">
            {(segment) => <DateSegment segment={segment} className={dateTimeSegment} />}
          </DateInput>
          {clearable && value && (
            <button
              type="button"
              aria-label="Clear time"
              disabled={disabled}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={() => onChange("")}
              className={cn(dateTimeButton, "size-8")}
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Choose time"
              disabled={disabled}
              onKeyDown={(event) => event.stopPropagation()}
              className={cn(dateTimeButton, "size-8")}
            >
              <Clock aria-hidden="true" className="size-4" />
            </button>
          </PopoverTrigger>
        </Group>
      </TimeField>
      <PopoverContent aria-label="Choose time" align="end" className="w-64 max-w-[calc(100vw-1rem)] rounded-xl">
        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1 text-sm font-medium">
            <span>Hour</span>
            <select className={pickerSelect} value={hour} onChange={(event) => setHour(Number(event.target.value))}>
              {hours.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>Minute</span>
            <select className={pickerSelect} value={minute} onChange={(event) => setMinute(Number(event.target.value))}>
              {minutes.map((item) => <option key={item} value={item}>{String(item).padStart(2, "0")}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>AM/PM</span>
            <select className={pickerSelect} value={period} onChange={(event) => setPeriod(event.target.value)}>
              <option>AM</option>
              <option>PM</option>
            </select>
          </label>
        </div>
        <Button type="button" onClick={applyTime} className="mt-4 w-full">Set time</Button>
      </PopoverContent>
    </Popover>
  );
}
