import { getScheduledJobs } from "@/lib/actions/schedule";
import { getMemberProfiles } from "@/lib/actions/member-profiles";
import { listOperationalAccounts } from "@/lib/actions/customers";
import { ScheduleClient } from "@/components/schedule/schedule-client";
import { calendarWeekBounds } from "@/lib/schedule/calendar-date";

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const { date } = await searchParams;
  const { start, end } = calendarWeekBounds(date);
  const [jobs, profiles, customers] = await Promise.all([
    getScheduledJobs(start, end),
    getMemberProfiles(),
    listOperationalAccounts(),
  ]);

  return (
    <ScheduleClient
      initialJobs={jobs}
      initialStart={start}
      initialEnd={end}
      profiles={profiles}
      customers={customers}
    />
  );
}
