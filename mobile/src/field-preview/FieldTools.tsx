import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Layers,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react-native";
import type { RoomAPI } from "../../field-preview/room";

type Job = {
  id?: string;
  number: string;
  title?: string;
  property_address?: string | null;
  scheduled_date: string | null;
  status: string;
};
type Props = {
  jobs: Job[];
  role: string;
  api: RoomAPI;
  onOpen: (
    id: string,
    mode: "Chat" | "Overview" | "Task" | "Tasks" | "Materials",
  ) => void;
  onClose: () => void;
};
type Room = Awaited<ReturnType<RoomAPI["load"]>>;
const C = {
  navy: "#162339",
  blue: "#2459bd",
  red: "#c03924",
  light: "#f3f6fa",
  muted: "#536780",
  line: "#dce5f0",
};
function key(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function jobDate(job: Job) {
  const value = job.scheduled_date?.slice(0, 10);
  return value &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
    ? value
    : null;
}
const pretty = (value: string) =>
  new Date(value + "T12:00:00").toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const status = (value: string) => value.replace(/_/g, " ");
const matches = (job: Job, query: string) =>
  query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) =>
      [job.number, job.title, job.property_address, status(job.status)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(word),
    );
function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={s.search}>
      <Search size={18} color={C.muted} />
      <TextInput
        accessibilityLabel={label}
        placeholder="Job number, title or address"
        placeholderTextColor={C.muted}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        style={s.searchInput}
      />
      {!!value && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Clear ${label.toLowerCase()}`}
          onPress={() => onChange("")}
          style={s.icon}
        >
          <X size={18} color={C.muted} />
        </Pressable>
      )}
    </View>
  );
}
function Button({
  label,
  onPress,
  disabled,
  primary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        primary && s.primary,
        disabled && s.disabled,
        pressed && s.pressed,
      ]}
    >
      <Text style={[s.buttonText, primary && s.white]}>{label}</Text>
    </Pressable>
  );
}
function JobCard({ job, onPress }: { job: Job; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open job ${job.number}`}
      accessibilityState={{ disabled: !job.id }}
      disabled={!job.id}
      onPress={onPress}
      style={({ pressed }) => [
        s.jobCard,
        !job.id && s.disabled,
        pressed && s.pressed,
      ]}
    >
      <View style={s.jobIcon}>
        <BriefcaseBusiness size={22} color={C.blue} />
      </View>
      <View style={s.grow}>
        <Text style={s.code}>
          {job.number} · {status(job.status)}
        </Text>
        <Text style={s.jobTitle}>{job.title || job.number}</Text>
        {!!job.property_address && (
          <Text style={s.hint}>{job.property_address}</Text>
        )}
        {!job.id && (
          <Text style={s.hint}>Open unavailable · refresh the job list</Text>
        )}
      </View>
      <ChevronRight size={19} color={C.blue} />
    </Pressable>
  );
}

export function Planner({ jobs, onOpen }: Props) {
  const today = key(new Date());
  const [month, setMonth] = useState(
      () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    ),
    [selected, setSelected] = useState(today),
    [mode, setMode] = useState<"day" | "all" | "unscheduled">("all"),
    [query, setQuery] = useState("");
  const filtered = jobs.filter((job) => matches(job, query));
  const count = new Map<string, number>();
  filtered.forEach((job) => {
    const date = jobDate(job);
    if (date) count.set(date, (count.get(date) || 0) + 1);
  });
  const offset = (month.getDay() + 6) % 7,
    days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const slots = Array.from(
    { length: Math.ceil((offset + days) / 7) * 7 },
    (_, index) => index - offset + 1,
  );
  const scheduled = filtered
    .filter((job) => !!jobDate(job))
    .sort(
      (a, b) =>
        jobDate(a)!.localeCompare(jobDate(b)!) ||
        a.number.localeCompare(b.number),
    );
  const rows =
    mode === "unscheduled"
      ? filtered.filter((job) => !jobDate(job))
      : mode === "day"
        ? scheduled.filter((job) => jobDate(job) === selected)
        : scheduled;
  const groups =
    mode === "unscheduled"
      ? ["Unscheduled"]
      : mode === "day"
        ? [selected]
        : [...new Set(rows.map((job) => jobDate(job)!))];
  const shift = (amount: number) =>
    setMonth((old) => new Date(old.getFullYear(), old.getMonth() + amount, 1));
  return (
    <View style={s.root}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.planner}
      >
        <SearchField
          label="Search schedule"
          value={query}
          onChange={setQuery}
        />
        <View style={s.calendar}>
          <View style={s.monthHeader}>
            <Text accessibilityRole="header" style={s.monthTitle}>
              {month.toLocaleDateString(undefined, {
                month: "long",
                year: "numeric",
              })}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              onPress={() => shift(-1)}
              style={s.icon}
            >
              <ChevronLeft size={22} color={C.blue} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              onPress={() => shift(1)}
              style={s.icon}
            >
              <ChevronRight size={22} color={C.blue} />
            </Pressable>
          </View>
          <View style={s.grid}>
            {["M", "T", "W", "T", "F", "S", "S"].map((name, index) => (
              <Text key={index} style={s.weekday}>
                {name}
              </Text>
            ))}
            {slots.map((number, index) => {
              if (number < 1 || number > days)
                return <View key={index} style={s.daySlot} />;
              const value = key(
                  new Date(month.getFullYear(), month.getMonth(), number),
                ),
                active = mode === "day" && selected === value,
                amount = count.get(value) || 0;
              return (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityLabel={`${pretty(value)}, ${amount} scheduled ${amount === 1 ? "job" : "jobs"}`}
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setSelected(value);
                    setMode("day");
                  }}
                  style={s.daySlot}
                >
                  <View
                    style={[
                      s.day,
                      active && s.daySelected,
                      value === today && !active && s.dayToday,
                    ]}
                  >
                    <Text
                      style={[
                        s.dayText,
                        active && s.white,
                        value === today && !active && s.todayText,
                      ]}
                    >
                      {number}
                    </Text>
                    <View
                      style={[
                        s.dot,
                        amount > 0 && {
                          backgroundColor: active ? "#fff" : C.blue,
                        },
                      ]}
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
          <View style={s.calendarFooter}>
            <Text style={s.hint}>• Scheduled jobs</Text>
            <Button
              label="Today"
              onPress={() => {
                setMonth(
                  new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                );
                setSelected(today);
                setMode("day");
              }}
            />
          </View>
        </View>
        <View style={s.actions}>
          {(
            [
              ["day", "Day"],
              ["all", "All dates"],
              ["unscheduled", "Unscheduled"],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === value }}
              onPress={() => setMode(value)}
              style={[s.segment, mode === value && s.segmentSelected]}
            >
              <Text style={[s.segmentText, mode === value && s.active]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text accessibilityLiveRegion="polite" style={s.hint}>
          {rows.length} {rows.length === 1 ? "job" : "jobs"}
          {query ? " matching your search" : ""} · Dates from work orders
        </Text>
        {!rows.length && (
          <View style={s.empty}>
            <CalendarDays size={30} color={C.muted} />
            <Text style={s.emptyTitle}>
              {query
                ? "No matching jobs"
                : mode === "unscheduled"
                  ? "No unscheduled jobs"
                  : mode === "day"
                    ? "Nothing scheduled for this day"
                    : "No scheduled jobs"}
            </Text>
            <Button
              label={
                query
                  ? "Clear search"
                  : mode === "unscheduled"
                    ? "Show scheduled jobs"
                    : "Show unscheduled jobs"
              }
              onPress={() =>
                query
                  ? setQuery("")
                  : setMode(mode === "unscheduled" ? "all" : "unscheduled")
              }
            />
          </View>
        )}
        {groups.map((group) => {
          const items =
            mode === "unscheduled"
              ? rows
              : rows.filter((job) => jobDate(job) === group);
          return items.length ? (
            <View key={group} style={s.group}>
              <Text accessibilityRole="header" style={s.sectionTitle}>
                {group === "Unscheduled"
                  ? group
                  : group === today
                    ? "Today · " + pretty(group)
                    : pretty(group)}
              </Text>
              {items.map((job, index) => (
                <JobCard
                  key={job.id || `${job.number}-${index}`}
                  job={job}
                  onPress={() => job.id && onOpen(job.id, "Overview")}
                />
              ))}
            </View>
          ) : null;
        })}
      </ScrollView>
    </View>
  );
}

export function FieldAssistant({ jobs, role, api, onOpen, onClose }: Props) {
  const [query, setQuery] = useState(""),
    [selected, setSelected] = useState<string | null>(null),
    [data, setData] = useState<Room | null>(null),
    [tab, setTab] = useState<"Summary" | "Tasks" | "Materials">("Summary"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [readAt, setReadAt] = useState("");
  const alive = useRef(true),
    sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sequence.current++;
    };
  }, []);
  useEffect(() => {
    sequence.current++;
    setData(null);
    setSelected(null);
    setError("");
    setBusy(false);
    setReadAt("");
  }, [api]);
  useEffect(() => {
    if (selected && !jobs.some((job) => job.id === selected)) {
      sequence.current++;
      setSelected(null);
      setData(null);
      setBusy(false);
      setReadAt("");
      setError("This job is no longer in your accessible job list.");
    }
  }, [jobs, selected]);
  async function load(id: string) {
    const version = ++sequence.current;
    setSelected(id);
    setData(null);
    setBusy(true);
    setError("");
    setReadAt("");
    try {
      const next = await api.load(id);
      if (alive.current && version === sequence.current) {
        setData(next);
        setReadAt(
          new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          }),
        );
      }
    } catch (e) {
      if (alive.current && version === sequence.current) {
        setData(null);
        setError(
          e instanceof Error && e.message === "ACCESS"
            ? "Access to this job is unavailable. Its records have been cleared."
            : "Could not read this job. Check your connection and retry.",
        );
      }
    } finally {
      if (alive.current && version === sequence.current) setBusy(false);
    }
  }
  function chooseAgain() {
    sequence.current++;
    setSelected(null);
    setData(null);
    setError("");
    setBusy(false);
    setTab("Summary");
    setReadAt("");
  }
  const results = jobs.filter((job) => matches(job, query));
  const pending =
    data?.tasks.filter(
      (task) => !["done", "completed"].includes(task.status),
    ) || [];
  const canAssign = ["owner", "admin"].includes(role) && !!data?.canAssign;
  const canSeeCost =
    ["owner", "admin"].includes(role) &&
    !!data &&
    ["owner", "admin"].includes(data.role);
  const money = (value: number) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: data?.currency || "AUD",
      }).format(value);
    } catch {
      return `${data?.currency || ""} ${value.toFixed(2)}`;
    }
  };
  const open = (mode: Parameters<Props["onOpen"]>[1]) => {
    if (selected && data && !busy) onOpen(selected, mode);
  };
  return (
    <View style={s.root}>
      <View style={s.assistantHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back from Kirei Assistant"
          onPress={onClose}
          style={s.icon}
        >
          <ArrowLeft size={23} color="#fff" />
        </Pressable>
        <View style={s.assistantMark}>
          <Sparkles size={22} color="#fff" />
        </View>
        <View style={s.grow}>
          <Text style={s.assistantTitle}>Kirei Assistant</Text>
          <Text style={s.headerHint}>Job tools · Connected records</Text>
        </View>
      </View>
      <ScrollView
        style={s.flex}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.assistantContent}
      >
        {!selected ? (
          <>
            <View style={s.welcome}>
              <Text accessibilityRole="header" style={s.welcomeTitle}>
                What needs your attention?
              </Text>
              <Text style={s.intro}>
                Choose a job to check its details, tasks and materials, then
                open the work you need to do.
              </Text>
              <Text style={s.hint}>
                Reads your available job records. No AI-generated answers.
              </Text>
            </View>
            <SearchField
              label="Search assistant jobs"
              value={query}
              onChange={setQuery}
            />
            {!!error && (
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            )}
            <Text style={s.sectionTitle}>Your jobs · {results.length}</Text>
            {results.map((job, index) => (
              <JobCard
                key={job.id || `${job.number}-${index}`}
                job={job}
                onPress={() => {
                  if (job.id) {
                    setTab("Summary");
                    void load(job.id);
                  }
                }}
              />
            ))}
            {!results.length && (
              <View style={s.empty}>
                <Search size={28} color={C.muted} />
                <Text style={s.emptyTitle}>
                  {query ? "No matching jobs" : "No accessible jobs"}
                </Text>
                {!!query && (
                  <Button
                    label="Clear job search"
                    onPress={() => setQuery("")}
                  />
                )}
              </View>
            )}
          </>
        ) : (
          <>
            <View style={s.selectedBar}>
              <Text style={s.selectedTitle}>
                {data?.job.number ||
                  jobs.find((job) => job.id === selected)?.number ||
                  "Job records"}
              </Text>
              <Button label="Change job" onPress={chooseAgain} />
            </View>
            {busy && (
              <View style={s.empty}>
                <ActivityIndicator color={C.blue} />
                <Text style={s.hint}>Reading job records…</Text>
              </View>
            )}
            {!!error && (
              <View style={s.errorBox}>
                <Text accessibilityRole="alert" style={s.error}>
                  {error}
                </Text>
                <Button
                  label="Retry job records"
                  disabled={busy}
                  onPress={() => void load(selected)}
                />
              </View>
            )}
            {data && (
              <>
                <View style={s.recordHeader}>
                  <View style={s.grow}>
                    <Text style={s.recordTitle}>
                      {data.job.title || data.job.number}
                    </Text>
                    <Text style={s.hint}>
                      {status(data.job.status)} · Read at {readAt}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Refresh assistant job records"
                    disabled={busy}
                    style={s.icon}
                    onPress={() => void load(selected)}
                  >
                    <RefreshCw size={21} color={C.blue} />
                  </Pressable>
                </View>
                <View style={s.actions}>
                  {(["Summary", "Tasks", "Materials"] as const).map((value) => (
                    <Pressable
                      key={value}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: tab === value }}
                      onPress={() => setTab(value)}
                      style={[s.segment, tab === value && s.segmentSelected]}
                    >
                      <Text style={[s.segmentText, tab === value && s.active]}>
                        {value}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {tab === "Summary" && (
                  <>
                    <View style={s.card}>
                      <Text style={s.label}>Site address</Text>
                      <Text selectable style={s.body}>
                        {data.job.property_address || "No address recorded"}
                      </Text>
                      <Text style={s.label}>Schedule</Text>
                      <Text style={s.body}>
                        {jobDate({ ...data.job, id: selected })
                          ? pretty(jobDate({ ...data.job, id: selected })!)
                          : "Not scheduled"}
                      </Text>
                      <Text style={s.label}>Description</Text>
                      <Text selectable style={s.body}>
                        {data.job.description || "No description recorded"}
                      </Text>
                      <Text style={s.label}>Worker notes</Text>
                      <Text selectable style={s.body}>
                        {data.job.worker_notes || "No worker notes recorded"}
                      </Text>
                    </View>
                    <View style={s.stats}>
                      <View style={s.stat}>
                        <ClipboardList size={21} color={C.blue} />
                        <Text style={s.statValue}>{pending.length}</Text>
                        <Text style={s.hint}>Open tasks</Text>
                      </View>
                      <View style={s.stat}>
                        <Layers size={21} color={C.blue} />
                        <Text style={s.statValue}>{data.materials.length}</Text>
                        <Text style={s.hint}>Material lines</Text>
                      </View>
                    </View>
                    <Text style={s.sectionTitle}>Next steps</Text>
                    <Action
                      label="Open job overview"
                      hint="Review the full job workspace"
                      icon={<BriefcaseBusiness size={22} color={C.blue} />}
                      onPress={() => open("Overview")}
                    />
                    <Action
                      label={
                        data.canPost ? "Write a job update" : "Read job updates"
                      }
                      hint="Company-visible job conversation"
                      icon={<MessageSquare size={22} color={C.blue} />}
                      onPress={() => open("Chat")}
                    />
                  </>
                )}
                {tab === "Tasks" && (
                  <>
                    <Text style={s.hint}>
                      {pending.length} open · {data.tasks.length} total
                    </Text>
                    {!data.tasks.length && (
                      <Text style={s.emptyText}>
                        No tasks recorded for this job.
                      </Text>
                    )}
                    {data.tasks.map((task) => (
                      <View style={s.card} key={task.id}>
                        <Text style={s.taskTitle}>{task.title}</Text>
                        <Text style={s.hint}>
                          {status(task.status)} ·{" "}
                          {task.assignee || "Unassigned"}
                        </Text>
                        <Text style={s.body}>
                          {task.due_date
                            ? "Due " + pretty(task.due_date)
                            : "No due date"}
                        </Text>
                      </View>
                    ))}
                    <Button
                      label="Open job tasks"
                      primary
                      onPress={() => open("Tasks")}
                    />
                  </>
                )}
                {tab === "Materials" && (
                  <>
                    {!data.materials.length && (
                      <Text style={s.emptyText}>
                        No materials recorded for this job.
                      </Text>
                    )}
                    {data.materials.map((material) => (
                      <View key={material.id} style={s.card}>
                        <Text style={s.taskTitle}>{material.name}</Text>
                        <Text style={s.body}>
                          {material.qty} {material.unit || "units"}
                        </Text>
                        {canSeeCost &&
                          material.unit_cost !== undefined &&
                          Number.isFinite(material.unit_cost) && (
                            <Text style={s.cost}>
                              {money(material.unit_cost)} per unit ·{" "}
                              {money(material.qty * material.unit_cost)} total
                            </Text>
                          )}
                      </View>
                    ))}
                    <Button
                      label="Open job materials"
                      primary
                      onPress={() => open("Materials")}
                    />
                  </>
                )}
                {canAssign && (
                  <Action
                    label="Create a job task"
                    hint="Choose the assignee and due date in the job"
                    icon={<ClipboardList size={22} color={C.blue} />}
                    onPress={() => open("Task")}
                  />
                )}
                <Text style={s.source}>
                  Source: current job details, tasks and material records.
                  Actions open the job workspace for review.
                </Text>
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
function Action({
  label,
  hint,
  icon,
  onPress,
}: {
  label: string;
  hint: string;
  icon: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [s.action, pressed && s.pressed]}
    >
      <View style={s.jobIcon}>{icon}</View>
      <View style={s.grow}>
        <Text style={s.actionTitle}>{label}</Text>
        <Text style={s.hint}>{hint}</Text>
      </View>
      <ChevronRight size={18} color={C.blue} />
    </Pressable>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.light },
  flex: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  planner: { padding: 14, gap: 13, paddingBottom: 28 },
  search: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingLeft: 12,
    paddingRight: 4,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    color: C.navy,
    paddingVertical: 11,
  },
  icon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted },
  calendar: {
    padding: 10,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 16,
  },
  monthHeader: { flexDirection: "row", alignItems: "center", paddingLeft: 4 },
  monthTitle: { flex: 1, fontSize: 17, fontWeight: "700", color: C.navy },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: {
    width: "14.285714%",
    textAlign: "center",
    fontSize: 11,
    color: C.muted,
    paddingVertical: 9,
  },
  daySlot: {
    width: "14.285714%",
    minHeight: 45,
    alignItems: "center",
    justifyContent: "center",
  },
  day: {
    width: "94%",
    minHeight: 42,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  dayText: { fontSize: 14, color: C.navy, fontWeight: "500" },
  daySelected: { backgroundColor: C.blue },
  dayToday: { backgroundColor: "#fff0eb" },
  todayText: { color: C.red, fontWeight: "700" },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: "transparent" },
  calendarFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 7,
    borderTopWidth: 1,
    borderColor: C.line,
    paddingTop: 7,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  segment: {
    minHeight: 44,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 10,
    backgroundColor: "#fff",
  },
  segmentSelected: { backgroundColor: "#eaf1ff", borderColor: "#b8cdef" },
  segmentText: { fontSize: 12, fontWeight: "600", color: C.muted },
  active: { color: C.blue },
  group: { gap: 9 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: C.navy },
  jobCard: {
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    padding: 13,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: "#fff",
  },
  jobIcon: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: "#eaf1ff",
    alignItems: "center",
    justifyContent: "center",
  },
  code: { fontSize: 11, color: C.blue, marginBottom: 4 },
  jobTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
    color: C.navy,
    marginBottom: 3,
  },
  empty: {
    paddingVertical: 24,
    paddingHorizontal: 10,
    alignItems: "center",
    gap: 12,
  },
  emptyTitle: { fontSize: 14, color: C.muted, textAlign: "center" },
  button: {
    minHeight: 44,
    padding: 11,
    borderRadius: 10,
    backgroundColor: "#eaf1ff",
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontSize: 12, fontWeight: "600", color: C.blue },
  primary: { backgroundColor: C.blue },
  white: { color: "#fff" },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
  assistantHeader: {
    backgroundColor: C.navy,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 12,
    gap: 9,
  },
  assistantMark: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "#2c466d",
    alignItems: "center",
    justifyContent: "center",
  },
  assistantTitle: { color: "#fff", fontSize: 18, fontWeight: "700" },
  headerHint: { color: "#c1d0e3", fontSize: 11, marginTop: 3 },
  assistantContent: { padding: 14, paddingBottom: 28, gap: 12 },
  welcome: { paddingVertical: 9, gap: 10 },
  welcomeTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: C.navy,
    lineHeight: 29,
  },
  intro: { fontSize: 14, lineHeight: 22, color: "#3e5675" },
  selectedBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  selectedTitle: { flex: 1, fontSize: 14, fontWeight: "700", color: C.blue },
  errorBox: {
    backgroundColor: "#fff0eb",
    padding: 13,
    borderRadius: 10,
    gap: 10,
  },
  error: { color: C.red, fontSize: 13, lineHeight: 20 },
  recordHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  recordTitle: {
    fontSize: 20,
    lineHeight: 27,
    fontWeight: "700",
    color: C.navy,
    marginBottom: 5,
  },
  card: {
    padding: 14,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 13,
    backgroundColor: "#fff",
    gap: 8,
  },
  label: { fontSize: 11, fontWeight: "700", color: C.muted, marginTop: 3 },
  body: { fontSize: 14, lineHeight: 21, color: C.navy },
  stats: { flexDirection: "row", gap: 10 },
  stat: {
    flex: 1,
    padding: 14,
    backgroundColor: "#eaf1ff",
    borderRadius: 13,
    gap: 5,
  },
  statValue: { fontSize: 23, fontWeight: "700", color: C.navy },
  action: {
    minHeight: 76,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  actionTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: C.blue,
    marginBottom: 3,
  },
  taskTitle: { fontSize: 15, lineHeight: 22, fontWeight: "600", color: C.navy },
  cost: { fontSize: 13, color: C.blue },
  emptyText: { padding: 14, fontSize: 13, color: C.muted, lineHeight: 20 },
  source: { fontSize: 11, lineHeight: 17, color: C.muted, marginTop: 5 },
});
