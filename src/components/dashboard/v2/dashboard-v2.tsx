"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Plus,
  FileCheck,
  Wrench,
  ChevronRight,
  MapPin,
  User,
  UserPlus,
  Calendar,
} from "@/components/ui/icons";
import { formatCurrency, cn } from "@/lib/utils";
import { useVocab, lower } from "@/components/layout/vocab-provider";
import type { WorkOrderWithCustomer } from "@/types/database";

export interface DashboardV2Stats {
  totalRevenue: number;
  outstanding: number;
  overdue: number;
  paidThisMonth: number;
  recentInvoices: Array<{
    id?: string;
    number?: string;
    status?: string;
    total?: number;
    due_date?: string;
    issue_date?: string;
    customers?: { name?: string } | null;
  }>;
  monthlyData: Array<{ month: string; revenue: number; invoiced: number }>;
}

const RANGES = [3, 6, 12] as const;
const FILTERS = ["All", "Paid", "Sent", "Overdue"] as const;
const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const SECONDARY = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-input bg-background px-3 text-sm font-medium hover:bg-secondary ${FOCUS}`;
const TEXT_LINK = `inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium underline-offset-4 hover:underline ${FOCUS}`;
const PANEL = "min-w-0 rounded-xl border border-border bg-card";

function Status({ value }: { value?: string }) {
  const status = (value || "Unknown").replaceAll("_", " ");
  const dot =
    value === "paid" || value === "completed"
      ? "bg-ok"
      : value === "overdue"
        ? "bg-bad"
        : "bg-primary";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium capitalize text-foreground">
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)}
      />
      {status}
    </span>
  );
}

export function DashboardV2({
  stats,
  currency = "GBP",
  todayJobs,
  greeting,
  workQueue,
}: {
  stats: DashboardV2Stats;
  currency?: string;
  todayJobs: WorkOrderWithCustomer[];
  greeting: string;
  workQueue?: ReactNode;
}) {
  const jobs = useVocab("/work-orders", "Work Orders");
  const [range, setRange] = useState<(typeof RANGES)[number]>(6);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const ledger = useRef<HTMLElement>(null);
  const series = useMemo(
    () => stats.monthlyData.slice(-range),
    [stats.monthlyData, range],
  );
  const rows = useMemo(
    () =>
      filter === "All"
        ? stats.recentInvoices
        : stats.recentInvoices.filter(
            (i) => (i.status ?? "").toLowerCase() === filter.toLowerCase(),
          ),
    [stats.recentInvoices, filter],
  );
  const split = useMemo(() => {
    const totals = new Map<string, number>();
    for (const invoice of stats.recentInvoices) {
      const name = invoice.customers?.name?.trim() || "Unattributed";
      totals.set(name, (totals.get(name) ?? 0) + Number(invoice.total ?? 0));
    }
    const all = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const parts = all.slice(0, 3);
    const rest = all.slice(3).reduce((total, [, value]) => total + value, 0);
    if (rest > 0) parts.push(["Other clients", rest]);
    return {
      parts,
      total: parts.reduce((total, [, value]) => total + value, 0),
    };
  }, [stats.recentInvoices]);

  function showOverdue() {
    setFilter("Overdue");
    ledger.current?.focus({ preventScroll: true });
    ledger.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  return (
    <div className="min-w-0 space-y-6 sm:space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {greeting}!
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-foreground/80">
            Your work today, and the business behind it.
          </p>
        </div>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Quick actions"
        >
          <Link
            href="/quotes/new"
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-semibold text-background hover:opacity-90 ${FOCUS}`}
          >
            <FileCheck aria-hidden="true" className="h-4 w-4" />
            New quote
          </Link>
          <Link href="/work-orders/new" className={SECONDARY}>
            <Wrench aria-hidden="true" className="h-4 w-4 text-primary" />
            New {lower(jobs.singular)}
          </Link>
          <Link href="/invoices/new" className={SECONDARY}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            New invoice
          </Link>
          <Link href="/customers/new" className={TEXT_LINK}>
            <UserPlus aria-hidden="true" className="mr-1 h-4 w-4" />
            New client
          </Link>
          <Link href="/leads" className={TEXT_LINK}>
            <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
            New lead
          </Link>
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className={PANEL} aria-labelledby="dashboard-today">
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-border px-5 py-3">
            <div>
              <h2 id="dashboard-today" className="text-base font-semibold">
                Schedule &amp; active work
              </h2>
              <p className="mt-1 text-xs text-foreground/80">
                {todayJobs.length} {lower(jobs.plural)} · scheduled today or
                still active
              </p>
            </div>
            <Link href="/schedule" className={TEXT_LINK}>
              Schedule
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
          {todayJobs.length === 0 ? (
            <div className="px-5 py-8">
              <Calendar
                aria-hidden="true"
                className="mb-3 h-5 w-5 text-primary"
              />
              <p className="text-sm font-medium">Nothing booked in today.</p>
              <p className="mt-1 text-sm text-foreground/80">
                Open the schedule to plan what’s next.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {todayJobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/work-orders/${job.id}`}
                    className={`flex items-start gap-3 rounded-lg p-5 hover:bg-secondary ${FOCUS}`}
                  >
                    <div className="w-16 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">
                      {job.start_time?.slice(0, 5) || (
                        <span className="text-xs font-normal text-foreground/80">
                          No time
                        </span>
                      )}
                      {job.scheduled_date && (
                        <span className="mt-1 block text-xs font-normal text-foreground/80">
                          {job.scheduled_date}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="[overflow-wrap:anywhere] text-sm font-semibold">
                          {job.title || job.customers?.name || jobs.singular}
                        </p>
                        <Status value={job.status} />
                      </div>
                      {job.customers?.name && (
                        <p className="mt-1 [overflow-wrap:anywhere] text-sm text-foreground/80">
                          {job.customers.name}
                        </p>
                      )}
                      {job.property_address && (
                        <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-foreground/80">
                          <MapPin
                            aria-hidden="true"
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          />
                          <span className="[overflow-wrap:anywhere]">
                            {job.property_address}
                          </span>
                        </p>
                      )}
                      {job.assigned_to_email && (
                        <p className="mt-1 flex items-start gap-1.5 text-xs text-foreground/80">
                          <User
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span className="break-all">
                            {job.assigned_to_email}
                          </span>
                        </p>
                      )}
                    </div>
                    <ChevronRight
                      aria-hidden="true"
                      className="mt-1 h-4 w-4 shrink-0 text-foreground/70"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        {workQueue}
      </div>

      <section aria-labelledby="dashboard-finances" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="dashboard-finances" className="text-base font-semibold">
            Business overview
          </h2>
        </div>
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Revenue, all time", stats.totalRevenue],
            ["Outstanding", stats.outstanding],
            ["Overdue", stats.overdue],
            ["Collected this month", stats.paidThisMonth],
          ].map(([label, value]) => (
            <div key={String(label)} className="min-w-0 bg-card p-5">
              <dt className="text-sm text-foreground/80">{label}</dt>
              <dd className="mt-2 [overflow-wrap:anywhere] text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(Number(value), currency)}
                {label === "Overdue" && stats.overdue > 0 && (
                  <button
                    type="button"
                    onClick={showOverdue}
                    className={`mt-2 block min-h-9 rounded text-left text-xs font-medium underline underline-offset-4 ${FOCUS}`}
                  >
                    Review recent overdue invoices
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className={PANEL} aria-labelledby="dashboard-revenue">
          <div className="flex flex-wrap items-start justify-between gap-3 p-5">
            <div>
              <h2 id="dashboard-revenue" className="text-base font-semibold">
                Revenue flow
              </h2>
              <p className="mt-1 text-xs text-foreground/80">
                Paid invoices by invoice month · {series.length} months shown
              </p>
            </div>
            <div
              role="group"
              aria-label="Revenue time range"
              className="flex gap-1 rounded-lg bg-secondary p-1"
            >
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  aria-pressed={range === r}
                  disabled={r === 12 && stats.monthlyData.length < 12}
                  title={
                    r === 12 && stats.monthlyData.length < 12
                      ? "Twelve months of data are not available"
                      : undefined
                  }
                  className={cn(
                    `min-h-9 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`,
                    range === r
                      ? "bg-foreground text-background"
                      : "text-foreground hover:bg-background",
                  )}
                >
                  {r}M
                </button>
              ))}
            </div>
          </div>
          <RevenueFlow series={series} currency={currency} />
        </section>
        <section
          className={cn(PANEL, "p-5")}
          aria-labelledby="dashboard-client-totals"
        >
          <h2 id="dashboard-client-totals" className="text-base font-semibold">
            Recent invoice amounts by client
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-foreground/80">
            Totals include paid and unpaid invoices from the recent list.
          </p>
          {split.total <= 0 ? (
            <p className="py-8 text-sm text-foreground/80">
              No invoice amounts to show yet.
            </p>
          ) : (
            <ul className="mt-6 space-y-5">
              {split.parts.map(([name, value]) => (
                <li key={name}>
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="min-w-0 [overflow-wrap:anywhere] font-medium">
                      {name}
                    </span>
                    <span className="tabular-nums">
                      {formatCurrency(value, currency)}
                    </span>
                  </div>
                  <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${Math.max(0, Math.min(100, (value / split.total) * 100))}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-foreground/80">
                    {Math.round((value / split.total) * 100)}% of recent invoice
                    amounts
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section
        ref={ledger}
        tabIndex={-1}
        className={cn(
          PANEL,
          "scroll-mt-6 focus:outline-none focus:ring-2 focus:ring-ring",
        )}
        aria-labelledby="dashboard-invoices"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div>
            <h2 id="dashboard-invoices" className="text-base font-semibold">
              Recent invoices
            </h2>
            <p className="mt-1 text-xs text-foreground/80">
              Filters apply to the latest {stats.recentInvoices.length} invoices
              shown here.
            </p>
          </div>
          <Link href="/invoices" className={TEXT_LINK}>
            All invoices
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
        <div
          role="group"
          aria-label="Filter recent invoices"
          className="flex flex-wrap gap-1 border-b border-border px-5 pb-4"
        >
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={cn(
                `min-h-10 rounded-lg px-4 text-sm font-medium ${FOCUS}`,
                filter === f
                  ? "bg-foreground text-background"
                  : "text-foreground/80 hover:bg-secondary",
              )}
            >
              {f}
            </button>
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {rows.length} {filter === "All" ? "" : `${filter.toLowerCase()} `}
          invoices shown
        </div>
        {rows.length === 0 ? (
          <div className="p-6">
            <p className="text-sm font-medium">
              {filter === "All"
                ? "No invoices yet."
                : `No ${filter.toLowerCase()} invoices in this recent list.`}
            </p>
            <Link
              href={filter === "All" ? "/invoices/new" : "/invoices"}
              className={TEXT_LINK}
            >
              {filter === "All" ? "Create an invoice" : "View all invoices"}
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((inv, i) => (
              <li key={inv.id ?? `${inv.number}-${i}`}>
                <Link
                  href={inv.id ? `/invoices/${inv.id}` : "/invoices"}
                  className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-5 py-4 hover:bg-secondary sm:grid-cols-[100px_minmax(0,1fr)_100px_130px] sm:items-center ${FOCUS}`}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere] text-xs text-foreground/80 sm:text-sm">
                    {inv.number ?? "Unnumbered"}
                  </span>
                  <span className="col-start-1 row-start-2 min-w-0 [overflow-wrap:anywhere] text-sm font-medium sm:col-start-2 sm:row-start-1">
                    {inv.customers?.name ?? "Unattributed"}
                    {inv.issue_date && (
                      <span className="mt-1 block text-xs font-normal text-foreground/80">
                        Issued {inv.issue_date}
                      </span>
                    )}
                  </span>
                  <span className="col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start">
                    <Status value={inv.status} />
                  </span>
                  <span className="col-start-2 row-start-1 min-w-0 [overflow-wrap:anywhere] text-right text-sm font-semibold tabular-nums sm:col-start-4">
                    {formatCurrency(Number(inv.total ?? 0), currency)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function RevenueFlow({
  series,
  currency,
}: {
  series: Array<{ month: string; revenue: number }>;
  currency: string;
}) {
  const gradientId = useId();
  if (series.length === 0)
    return (
      <p className="px-5 pb-8 text-sm text-foreground/80">
        No revenue recorded yet.
      </p>
    );
  const W = 640,
    H = 160,
    PAD = 8;
  const peak = Math.max(...series.map((m) => m.revenue), 0),
    scale = Math.max(peak, 1);
  const points = series.map((m, i) => [
    PAD +
      (series.length > 1
        ? (i * (W - PAD * 2)) / (series.length - 1)
        : (W - PAD * 2) / 2),
    H - PAD - (m.revenue / scale) * (H - PAD * 2),
  ]);
  const line = points.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
  return (
    <div className="px-5 pb-5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block aspect-[4/1] w-full"
        role="img"
        aria-label={`Paid invoice totals by month. Highest month ${formatCurrency(peak, currency)}. Exact values below.`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stopColor="hsl(var(--primary))"
              stopOpacity="0.16"
            />
            <stop
              offset="100%"
              stopColor="hsl(var(--primary))"
              stopOpacity="0"
            />
          </linearGradient>
        </defs>
        <path
          d={`${line} L${points[points.length - 1][0]},${H - PAD} L${points[0][0]},${H - PAD} Z`}
          fill={`url(#${gradientId})`}
        />
        <path
          d={line}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="2.5"
        />
        {points.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="3" fill="hsl(var(--primary))" />
        ))}
      </svg>
      <div
        className="mt-2 flex justify-between gap-1 text-xs text-foreground/80"
        aria-hidden="true"
      >
        {series.map((m, i) => (
          <span key={`${m.month}-${i}`}>{m.month}</span>
        ))}
      </div>
      <details className="mt-4 text-xs">
        <summary className={`cursor-pointer rounded py-2 font-medium ${FOCUS}`}>
          View monthly amounts
        </summary>
        <dl className="mt-2 grid gap-2">
          {series.map((m, i) => (
            <div key={`${m.month}-${i}`} className="flex justify-between gap-4">
              <dt>{m.month}</dt>
              <dd className="tabular-nums">
                {formatCurrency(m.revenue, currency)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
