"use client";

import { BriefingWidget } from "@/components/briefing/briefing-widget";
import { TasksWidget } from "@/components/tasks/tasks-widget";
import { OutlookWidget } from "@/components/dashboard/outlook-widget";
import { NewLeadsWidget } from "@/components/dashboard/new-leads-widget";
import {
  DashboardV2,
  type DashboardV2Stats,
} from "@/components/dashboard/v2/dashboard-v2";
import type { WorkOrderWithCustomer } from "@/types/database";

interface DashboardClientProps {
  todayJobs: WorkOrderWithCustomer[];
  stats: DashboardV2Stats;
  currency?: string;
}

export function DashboardClient({
  stats,
  currency = "GBP",
  todayJobs,
}: DashboardClientProps) {
  const hour = new Date().getHours();
  const greeting =
    hour < 5
      ? "Late night"
      : hour < 12
        ? "Morning"
        : hour < 18
          ? "Afternoon"
          : "Evening";
  return (
    <div className="min-w-0 space-y-8">
      <DashboardV2
        stats={stats}
        currency={currency}
        todayJobs={todayJobs}
        greeting={greeting}
        workQueue={<TasksWidget />}
      />
      <section
        aria-label="Business updates"
        className="grid min-w-0 items-start gap-5 lg:grid-cols-2"
      >
        <NewLeadsWidget />
        <BriefingWidget />
        <div className="min-w-0 lg:col-span-2">
          <OutlookWidget />
        </div>
      </section>
    </div>
  );
}
