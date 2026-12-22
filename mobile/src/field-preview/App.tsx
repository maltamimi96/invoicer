import { Navigation, type Tab } from "./Navigation";
import release from "./version.json";
import React, { useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StatusBar,
  Text,
  TextInput,
  View,
  StyleSheet,
  ScrollView,
  Alert,
  BackHandler,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  Plus,
  MessagesSquare,
  ArrowLeft,
  BriefcaseBusiness,
  ChevronRight,
  Search,
  CalendarDays,
} from "lucide-react-native";
import type { StaffAPI } from "../../field-preview/staff";
import StaffChat from "./StaffChat";
import QuickAdd from "./QuickAdd";
import BusinessLogo from "./BusinessLogo";
import Chat, { type Message, type Draft } from "./Chat";
import type { RoomAPI } from "../../field-preview/room";
type Snapshot = { jobs: Job[]; asOf: string };
type Job = {
  id?: string;
  title?: string;
  property_address?: string | null;
  number: string;
  status: string;
  scheduled_date: string | null;
};
const jobKey = (j: Job) => j.id ?? j.number;
type Thread = { messages: Message[]; draft: Draft };
const empty: Thread = { messages: [], draft: { text: "", replyId: null } };
const navy = "#162339",
  blue = "#1456cf";
const label = (j: Job) =>
  j.status.replace("_", " ").replace(/^./, (c) => c.toUpperCase());
const date = (j: Job) =>
  j.scheduled_date
    ? new Date(j.scheduled_date + "T12:00:00").toLocaleDateString("en-AU", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Not scheduled";
const filters = ["All", "Active", "Draft", "Completed"];
type Controls = {
  Room?: React.ComponentType<{
    api: RoomAPI;
    jobId: string;
    initial: "Chat" | "Overview" | "Task";
  }>;
  room?: RoomAPI;
  staff?: StaffAPI;
  refresh?: () => void;
  busy?: boolean;
  account?: { name: string; role: string; logo_url?: string };
  created?: (job: Awaited<ReturnType<RoomAPI["draft"]>>) => void;
  switchBusiness?: () => void;
  close?: () => void;
};
export default function App({
  snapshot,
  ...controls
}: { snapshot: Snapshot } & Controls) {
  return (
    <SafeAreaProvider>
      <Workspace {...snapshot} {...controls} />
    </SafeAreaProvider>
  );
}
function Workspace({
  jobs,
  Room,
  room,
  staff,
  created,
  asOf,
  refresh,
  busy,
  account,
  switchBusiness,
  close,
}: Snapshot & Controls) {
  const [staffMode, staffOpen] = useState<"list" | "create" | null>(null);
  const [adding, add] = useState(false);
  const [startTask, taskMode] = useState(false);
  const attempt = React.useRef<{ signature: string; key: string } | null>(null);
  function pick(id: string, mode: "Chat" | "Task") {
    add(false);
    taskMode(mode === "Task");
    show(false);
    direct(false);
    switchTab("Chats");
    open(id);
  }
  const [selection, open] = useState<string | null>(null);
  const job = jobs.find((item) => jobKey(item) === selection) ?? null;
  const [details, show] = useState(false);
  const [tab, switchTab] = useState<Tab>("Chats");
  const offsets = React.useRef<Record<Tab, number>>({
    Chats: 0,
    Jobs: 0,
    Schedule: 0,
    More: 0,
  });
  const [preferences, save] = useState<
    Partial<Record<Tab, { query: string; filter: string }>>
  >({});
  const { query, filter } = preferences[tab] || { query: "", filter: "All" };
  const search = (value: string) => {
    offsets.current[tab] = 0;
    save({ ...preferences, [tab]: { query: value, filter } });
  };
  const select = (value: string) => {
    offsets.current[tab] = 0;
    save({ ...preferences, [tab]: { query, filter: value } });
  };
  const [fromList, direct] = useState(false);
  React.useEffect(() => {
    if (selection && !job) {
      open(null);
      show(false);
      direct(false);
    }
  }, [selection, job]);
  const [recent, prioritize] = useState<string[]>([]);
  const [threads, set] = useState<Record<string, Thread>>({});
  const thread = (job && threads[jobKey(job)]) || empty;
  function patch(change: (t: Thread) => Partial<Thread>) {
    if (job)
      set((old) => {
        const prev = old[jobKey(job)] || empty;
        return { ...old, [jobKey(job)]: { ...prev, ...change(prev) } };
      });
  }
  function back() {
    if (details && !fromList) show(false);
    else {
      open(null);
      show(false);
      direct(false);
    }
  }
  React.useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (staffMode) {
        staffOpen(null);
        return true;
      }
      if (!job) {
        if (tab === "Chats") return false;
        switchTab("Chats");
        return true;
      }
      back();
      return true;
    });
    return () => sub.remove();
  }, [job, details, fromList, tab, staffMode]);
  if (staff && staffMode)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: "#f6f7fa" }}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <StaffChat
            api={staff}
            onClose={() => staffOpen(null)}
            composing={staffMode === "create"}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  const filtered = jobs.filter(
    (j) =>
      (filter === "All" ||
        (filter === "Active"
          ? ["in_progress", "assigned"].includes(j.status)
          : label(j) === filter)) &&
      [j.number, j.title, j.property_address]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (tab === "Schedule")
    filtered.sort((a, b) =>
      (a.scheduled_date || "9999").localeCompare(b.scheduled_date || "9999"),
    );
  if (tab === "Chats")
    filtered.sort(
      (a, b) =>
        (recent.indexOf(jobKey(a)) + 1 || Infinity) -
        (recent.indexOf(jobKey(b)) + 1 || Infinity),
    );
  const Icon =
    tab === "Chats"
      ? MessagesSquare
      : tab === "Schedule"
        ? CalendarDays
        : BriefcaseBusiness;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: job ? navy : "#f6f7fa" }}>
      <StatusBar barStyle={job ? "light-content" : "dark-content"} />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: "#f6f7fa" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {job ? (
          <View
            style={{
              backgroundColor: navy,
              paddingHorizontal: 16,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Pressable accessibilityRole="button" style={s.row} onPress={back}>
              <ArrowLeft color="white" />
              <Text style={s.white}>
                {details && !fromList ? "Back to notes" : tab}
              </Text>
            </Pressable>
            {account && <BusinessLogo business={account} size={34} />}
          </View>
        ) : (
          <View
            style={{
              paddingHorizontal: 18,
              paddingTop: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
            }}
          >
            {account && (
              <Pressable
                accessibilityRole={switchBusiness ? "button" : undefined}
                accessibilityLabel={
                  switchBusiness
                    ? "Switch business from " + account.name
                    : account.name
                }
                disabled={!switchBusiness || busy}
                onPress={switchBusiness}
                style={{ marginRight: 12 }}
              >
                <BusinessLogo business={account} />
              </Pressable>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              {account && (
                <Text
                  numberOfLines={1}
                  style={{ color: "#526682", fontSize: 14, fontWeight: "600" }}
                >
                  {account.name}
                </Text>
              )}
              <Text
                accessibilityRole="header"
                style={{
                  color: navy,
                  fontSize: 28,
                  fontWeight: "800",
                  letterSpacing: -0.8,
                }}
              >
                {tab}
              </Text>
            </View>
            {room && account && account.role !== "viewer" && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add new"
                onPress={() => add(true)}
                style={({ pressed }) => ({
                  marginLeft: 6,
                  backgroundColor: pressed ? "#a72c15" : "#c93417",
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                })}
              >
                <Plus size={27} color="white" strokeWidth={2.5} />
              </Pressable>
            )}
          </View>
        )}
        {!job && tab === "More" ? (
          <ScrollView
            contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 106 }}
          >
            {account && (
              <View style={{ gap: 5 }}>
                <Text style={s.title}>{account.name}</Text>
                <Text style={[s.sub, { textTransform: "capitalize" }]}>
                  {account.role}
                  {account.role === "worker" ? " · Assigned jobs only" : ""}
                </Text>
              </View>
            )}
            {switchBusiness && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={switchBusiness}
                style={s.card}
              >
                <Text style={s.title}>Switch business</Text>
              </Pressable>
            )}
            <Text style={s.title}>Work order shortcuts</Text>
            {["Active", "Draft", "Completed"].map((f) => (
              <Pressable
                accessibilityRole="button"
                key={f}
                style={s.card}
                onPress={() => {
                  offsets.current.Jobs = 0;
                  save({ ...preferences, Jobs: { query: "", filter: f } });
                  switchTab("Jobs");
                }}
              >
                <BriefcaseBusiness color={blue} />
                <Text style={[s.title, { flex: 1 }]}>{f} jobs</Text>
                <Text style={s.sub}>
                  {
                    jobs.filter((j) =>
                      f === "Active"
                        ? ["assigned", "in_progress"].includes(j.status)
                        : label(j) === f,
                    ).length
                  }
                </Text>
                <ChevronRight color={blue} />
              </Pressable>
            ))}
            {refresh && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={s.card}
                onPress={refresh}
              >
                <Text style={s.title}>
                  {busy ? "Refreshing…" : "Refresh work orders"}
                </Text>
              </Pressable>
            )}
            {close && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={s.card}
                onPress={() =>
                  Alert.alert(
                    "Sign out of Kirei?",
                    "Your connection and unsaved drafts will be cleared.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Sign out",
                        style: "destructive",
                        onPress: close,
                      },
                    ],
                  )
                }
              >
                <Text style={s.title}>Sign out</Text>
              </Pressable>
            )}
            <Text style={s.title}>About Kirei</Text>
            <Text style={s.sub}>
              Kirei Field {release.version} ({release.build}) · {jobs.length}{" "}
              work orders{"\n"}
              {refresh ? "Last refreshed" : "Snapshot from"}{" "}
              {new Date(asOf).toLocaleString("en-AU")}
              {refresh && jobs.length === 200 ? " · Latest 200 only" : ""}
            </Text>
            <Text style={s.sub}>
              {room
                ? "Job updates and tasks are shared company records. Locking clears unsent drafts."
                : "Chats are private notes on this phone. Locking clears them."}
            </Text>
          </ScrollView>
        ) : !job ? (
          <>
            <View style={{ padding: 14, gap: 10, flexShrink: 1 }}>
              {tab === "Chats" && staff && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Staff conversations"
                  onPress={() => staffOpen("list")}
                  style={s.card}
                >
                  <MessagesSquare color={blue} size={22} />
                  <Text style={[s.title, { flex: 1 }]}>
                    Staff conversations
                  </Text>
                  <ChevronRight color={blue} />
                </Pressable>
              )}
              <View style={[s.card, { paddingVertical: 0 }]}>
                <Search color="#526682" size={20} />
                <TextInput
                  value={query}
                  onChangeText={search}
                  accessibilityLabel="Search work order number"
                  accessibilityRole="search"
                  placeholder={
                    room
                      ? "Search jobs, numbers or addresses"
                      : "Search work order number"
                  }
                  placeholderTextColor="#526682"
                  style={{ flex: 1, minHeight: 48, color: navy }}
                />
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {filters.map((f) => (
                  <Pressable
                    key={f}
                    accessibilityRole="button"
                    accessibilityState={{ selected: f === filter }}
                    onPress={() => select(f)}
                    style={[
                      s.pill,
                      { backgroundColor: f === filter ? navy : "white" },
                    ]}
                  >
                    <Text
                      style={{
                        color: f === filter ? "white" : navy,
                        fontWeight: "600",
                      }}
                    >
                      {f}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <Text style={s.sub}>
                {filtered.length}{" "}
                {tab === "Chats"
                  ? room
                    ? "job chats · Company updates"
                    : "job chats · Private notes only"
                  : room
                    ? "work orders"
                    : "work orders · Read only"}
              </Text>
            </View>
            <FlatList
              key={tab}
              data={filtered}
              contentOffset={{ x: 0, y: offsets.current[tab] }}
              onScroll={(e) => {
                offsets.current[tab] = Math.max(
                  0,
                  e.nativeEvent.contentOffset.y,
                );
              }}
              scrollEventThrottle={100}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                paddingHorizontal: 14,
                gap: 10,
                paddingBottom: 106,
              }}
              keyExtractor={jobKey}
              ListEmptyComponent={
                <Text style={s.sub}>
                  {account?.role === "worker" && !jobs.length
                    ? "No assigned jobs. Ask your manager to check your crew profile."
                    : "No matching work orders"}
                </Text>
              }
              renderItem={({ item: j }) => (
                <Pressable
                  style={s.card}
                  accessibilityRole="button"
                  onPress={() => {
                    taskMode(false);
                    direct(tab !== "Chats");
                    show(tab !== "Chats");
                    open(jobKey(j));
                  }}
                >
                  <View style={s.icon}>
                    <Icon color={blue} />
                  </View>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={s.title}>
                      {tab === "Schedule" ? date(j) : j.number}
                    </Text>
                    <Text style={s.sub}>
                      {label(j)} · {tab === "Schedule" ? j.number : date(j)}
                    </Text>
                    {!!j.title && (
                      <Text
                        numberOfLines={2}
                        style={{ color: navy, fontWeight: "600" }}
                      >
                        {j.title}
                      </Text>
                    )}
                    {!!j.property_address && (
                      <Text numberOfLines={2} style={s.sub}>
                        {j.property_address}
                      </Text>
                    )}
                    {tab === "Chats" &&
                      !!threads[jobKey(j)]?.messages.length && (
                        <Text numberOfLines={1} style={{ color: blue }}>
                          {threads[jobKey(j)].messages.at(-1)?.text}
                        </Text>
                      )}
                  </View>
                  <ChevronRight color={blue} />
                </Pressable>
              )}
            />
          </>
        ) : Room && room && job.id ? (
          <Room
            key={job.id}
            jobId={job.id}
            api={room}
            initial={startTask ? "Task" : tab === "Chats" ? "Chat" : "Overview"}
          />
        ) : details ? (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16 }}>
            <Text style={[s.title, { fontSize: 26 }]}>{job.number}</Text>
            <View style={s.card}>
              <CalendarDays color={blue} />
              <View style={{ flex: 1 }}>
                <Text style={s.title}>{label(job)}</Text>
                <Text style={s.sub}>{date(job)}</Text>
              </View>
            </View>
            <Text style={s.sub}>
              Field test · {thread.messages.length} private notes. This preview
              excludes customer details and cannot change the work order.
            </Text>
            <Pressable
              style={[s.pill, { backgroundColor: blue }]}
              accessibilityRole="button"
              accessibilityLabel="Open notes"
              onPress={() => {
                direct(false);
                show(false);
              }}
            >
              <Text style={s.white}>Open notes</Text>
            </Pressable>
          </ScrollView>
        ) : (
          <Chat
            number={job.number}
            status={label(job)}
            date={date(job)}
            onJob={() => show(true)}
            messages={thread.messages}
            draft={thread.draft}
            setMessages={(fn) => {
              prioritize((old) => [
                jobKey(job),
                ...old.filter((n) => n !== jobKey(job)),
              ]);
              patch((t) => ({ messages: fn(t.messages) }));
            }}
            updateDraft={(d) => patch((t) => ({ draft: { ...t.draft, ...d } }))}
          />
        )}
        {adding && room && created && account && account.role !== "viewer" && (
          <QuickAdd
            role={account.role}
            business={account.name}
            jobs={jobs}
            onStaff={
              staff?.canWrite
                ? () => {
                    add(false);
                    staffOpen("create");
                  }
                : undefined
            }
            onPick={pick}
            onClose={() => add(false)}
            onCreate={async (title, address, date) => {
              const signature = JSON.stringify([title, address, date]);
              if (attempt.current?.signature !== signature)
                attempt.current = { signature, key: room.requestId() };
              const result = await room.draft(
                title,
                address,
                date,
                attempt.current.key,
              );
              attempt.current = null;
              created(result);
              pick(result.id, "Chat");
            }}
          />
        )}
        {!job && <Navigation active={tab} onChange={switchTab} />}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  white: { color: "white", fontSize: 17, fontWeight: "700" },
  title: { fontSize: 18, color: navy, fontWeight: "700" },
  sub: { color: "#50647e", lineHeight: 21 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "white",
    padding: 14,
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#dee5ee",
  },
  icon: {
    backgroundColor: "#edf3ff",
    padding: 11,
    borderRadius: 15,
    borderBottomWidth: 2,
    borderBottomColor: "#dc351b",
  },
  pill: {
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: 22,
  },
});
