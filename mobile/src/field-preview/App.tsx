import { GestureHandlerRootView } from "react-native-gesture-handler";
import type {
  Integration,
  ThreadConfig,
  Target,
  ChatAlert,
  Destination,
} from "../../field-preview/messaging";
import { PrivateSheet, type ExitGuard } from "./ScreenSafety";
import { KIcon, Navigation, type Tab } from "./Navigation";
import { recentText } from "../../field-preview/recentText";
import release from "./version.json";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StatusBar,
  Text,
  View,
  StyleSheet,
  ScrollView,
  Alert,
  BackHandler,
  AppState,
  useWindowDimensions,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  Plus,
  Bell,
  ChevronLeft,
  ChevronDown,
  Users,
  X,
  LayoutGrid,
  MessageSquare,
  CheckSquare,
  RefreshCw,
  ArrowLeftRight,
  Pin,
  LogOut,
  BriefcaseBusiness,
  CalendarDays,
} from "lucide-react-native";
import type { StaffAPI } from "../../field-preview/staff";
import StaffChat from "./StaffChat";
import GlassHeader, { HeaderToolsProvider } from "./GlassHeader";
import QuickAdd from "./QuickAdd";
import BusinessLogo from "./BusinessLogo";
import Chat, { type Message, type Draft } from "./Chat";
import type { RoomAPI } from "../../field-preview/room";
type Snapshot = { jobs: Job[]; asOf: string };
import {
  Inbox,
  Avatar,
  Find,
  jobItem,
  teamItem,
  isUnread,
  status as label,
  type Job,
  type Mode,
  type Pref,
  type Item,
} from "./Inbox";
import { Planner, FieldAssistant } from "./FieldTools";
import type { StaffThread } from "../../field-preview/staff";
const jobKey = (j: Job) => j.id ?? j.number;
type Thread = { messages: Message[]; draft: Draft };
const empty: Thread = { messages: [], draft: { text: "", replyId: null } };
const charcoal = "#0b0b0c";
const navy = "#12233F",
  blue = "#3382ff";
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
  resumeChat?: React.MutableRefObject<{
    uid: string;
    businessId: string;
    role: string;
    target: Target;
  } | null>;
  profile?: React.ReactNode;
  integration?: Integration;
  Room?: React.ComponentType<{
    renderHeader?: (controls: {
      onView: () => void;
      onRefresh: () => void;
      busy: boolean;
    }) => React.ReactNode;
    api: RoomAPI;
    messaging?: ThreadConfig;
    jobId: string;
    initial: Mode;
    initialOrder?: string;
    exitGuard?: ExitGuard;
    onSection?: (chat: boolean) => void;
    onJobChange?: (
      job: import("../../field-preview/room").RoomData["job"],
    ) => void;
    onUpdate?: (text: string, createdAt: string) => void;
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
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {/* Keyboard coordinates are window-relative. Avoid at the window root,
          before the top inset and nested bottom safe area shift the origin. */}
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: navy }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <HeaderToolsProvider>
            <Workspace {...snapshot} {...controls} />
          </HeaderToolsProvider>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
function Workspace({
  resumeChat,
  profile,
  integration,
  jobs: sourceJobs,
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
  const compact = useWindowDimensions().width < 360;
  type Change = Pick<Job, "property_address" | "status" | "scheduled_date">;
  const [updates, update] = useState<Record<string, Change>>({});
  const jobs = React.useMemo(
    () => sourceJobs.map((job) => ({ ...job, ...updates[jobKey(job)] })),
    [sourceJobs, updates],
  );
  React.useEffect(() => update({}), [asOf]);
  const exitGuard: ExitGuard = React.useRef(null);
  function guarded(leave: () => void) {
    if (exitGuard.current) exitGuard.current(leave);
    else leave();
  }
  // An in-memory navigation hint only. Reopening still mounts the normal
  // chat gate with fresh membership checks, never old messages or images.
  const [resume] = useState(() => {
    const saved = resumeChat?.current;
    if (
      !saved ||
      !integration ||
      saved.uid !== integration.api.uid ||
      saved.businessId !== integration.api.businessId ||
      saved.role !== account?.role
    )
      return;
    if (
      saved.target.kind === "job" &&
      !sourceJobs.some((j) => j.id === saved.target.id)
    )
      return;
    return saved.target;
  });
  const [staffMode, staffOpen] = useState<{
    create?: boolean;
    id?: string;
  } | null>(resume?.kind === "staff" ? { id: resume.id } : null);
  // Never reuse one workspace's text in a new login, business or role.
  const recent = React.useMemo(
    () => (integration && !busy ? recentText() : undefined),
    [
      integration?.api,
      integration?.api.uid,
      integration?.api.businessId,
      account?.role,
      asOf,
      busy,
    ],
  );
  React.useLayoutEffect(() => {
    if (!recent) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") recent.clear();
    });
    return () => {
      subscription.remove();
      recent.clear();
    };
  }, [recent]);
  React.useLayoutEffect(() => {
    recent?.retain("job", jobs.map(jobKey));
  }, [recent, jobs]);
  const [directory, setDirectory] = useState<StaffThread[]>([]);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [focus, setFocus] = useState<ThreadConfig["focus"]>();
  const [alerts, setAlerts] = useState<ChatAlert[]>([]);
  const [readIds, markRead] = useState<Set<string>>(new Set());
  const read = React.useCallback((ids: string[]) => {
    markRead((old) =>
      ids.every((id) => old.has(id)) ? old : new Set([...old, ...ids]),
    );
  }, []);
  const [availability, available] = useState<
    "loading" | "ready" | "unavailable" | "error"
  >("loading");
  const [assistant, assist] = useState(false);
  const [adding, add] = useState(false);
  const [mode, setMode] = useState<Mode>("Chat");
  const [prefs, remember] = useState<Record<string, Pref>>({});
  const [posted, setPosted] = useState<
    Record<string, NonNullable<Job["latest"]>>
  >({});
  const [sheet, expand] = useState(false);
  React.useEffect(() => {
    setPosted({});
  }, [asOf]);
  const [more, find] = useState("");
  const [reload, invalidate] = useState(0);
  React.useEffect(() => {
    // The conversation refresh owns the directory while a staff chat is open.
    // Keep header identity separate from the temporary transcript.
    if (staff && staffMode && integration) return;
    if (!staff || staffMode) {
      setDirectory([]);
      return;
    }
    let valid = true,
      working = false;
    async function load() {
      if (working || !staff) return;
      working = true;
      try {
        const response = await staff.list();
        if (valid) {
          recent?.retain(
            "staff",
            response.threads.map((t) => t.id),
          );
          setDirectory(response.threads);
          setMembers(response.people);
          available("ready");
        }
      } catch (e) {
        if (valid) {
          recent?.retain("staff", []);
          setDirectory([]);
          setMembers([]);
          available(
            e instanceof Error && e.message === "UNAVAILABLE"
              ? "unavailable"
              : "error",
          );
        }
      } finally {
        working = false;
      }
    }
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      valid = false;
      clearInterval(timer);
    };
  }, [staff, staffMode, asOf, reload, integration, recent]);
  function change(id: string, patch: Pref) {
    remember((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  }
  const attempt = React.useRef<{ signature: string; key: string } | null>(null);
  const [orderFromChat, setOrderFromChat] = useState<{
    job: string;
    text: string;
  }>();
  function pick(id: string, next: Mode) {
    setOrderFromChat(undefined);
    add(false);
    assist(false);
    setFocus(undefined);
    setInChat(next === "Chat");
    setMode(next);
    show(!room && next === "Overview");
    direct(tab !== "Chats");
    open(id);
  }
  function visit(item: Item, next: Mode) {
    if (next === "Chat")
      change(item.id, {
        seen: item.activity || new Date().toISOString(),
        unread: false,
      });
    if (item.staff) {
      setFocus(undefined);
      staffOpen({ id: item.staff.id });
    } else pick(item.id, next);
  }
  const [inChat, setInChat] = useState(true);
  const [selection, open] = useState<string | null>(
    resume?.kind === "job" ? resume.id : null,
  );
  const job = jobs.find((item) => jobKey(item) === selection) ?? null;
  const activeThread: Target | undefined = staffMode?.id
    ? { kind: "staff", id: staffMode.id }
    : job?.id && inChat
      ? { kind: "job", id: job.id }
      : undefined;
  React.useLayoutEffect(() => {
    if (!resumeChat || !integration || !account) return;
    resumeChat.current = activeThread
      ? {
          uid: integration.api.uid,
          businessId: integration.api.businessId,
          role: account.role,
          target: activeThread,
        }
      : null;
  }, [
    resumeChat,
    integration?.api,
    account?.role,
    activeThread?.kind,
    activeThread?.id,
  ]);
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
  const [priority, prioritize] = useState<string[]>([]);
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
      if (assistant) {
        assist(false);
        return true;
      }
      if (staffMode) {
        guarded(() => staffOpen(null));
        return true;
      }
      if (!job) {
        if (tab === "Chats") return false;
        switchTab("Chats");
        return true;
      }
      guarded(back);
      return true;
    });
    return () => sub.remove();
  }, [job, details, fromList, tab, staffMode, assistant]);
  const destinations: Destination[] = [
    ...jobs.flatMap((j) =>
      j.id
        ? [
            {
              kind: "job" as const,
              id: j.id,
              label: j.title || j.number,
              hint: j.number + " · Company-visible",
            },
          ]
        : [],
    ),
    ...directory.map((t) => ({
      kind: "staff" as const,
      id: t.id,
      label: t.title,
      hint:
        t.kind === "group"
          ? "Group · " + t.participants.length + " members"
          : "Direct · Participants only",
    })),
  ];
  function go(t: Target, messageId?: string) {
    guarded(() => {
      assist(false);
      add(false);
      expand(false);
      switchTab("Chats");
      open(null);
      staffOpen(null);
      if (t.kind === "staff") staffOpen({ id: t.id });
      else pick(t.id, "Chat");
      setFocus(messageId ? { target: t, id: messageId } : undefined);
      change(t.kind === "staff" ? "staff:" + t.id : t.id, { unread: false });
    });
  }
  const messaging: ThreadConfig | undefined = integration
    ? {
        api: integration.api,
        alerts,
        recent,
        purge: (target) => {
          recent?.forget(target);
          integration.purge?.(target);
        },
        Thread: integration.Thread,
        focus,
        onRead: read,
        navigate: go,
        orderForJob:
          room?.purchasing &&
          (account?.role === "owner" || account?.role === "admin")
            ? (id, text) => {
                if (!jobs.some((j) => j.id === id)) return;
                guarded(() => {
                  staffOpen(null);
                  pick(id, "Overview");
                  setOrderFromChat({ job: id, text });
                });
              }
            : undefined,
        choices: [
          ...destinations,
          ...members.map((m) => ({
            id: m.id,
            kind: "person" as const,
            label: m.name,
            hint: "Team member",
          })),
        ],
        destinations: account?.role === "viewer" ? [] : destinations,
      }
    : undefined;
  const tools =
    room && account
      ? {
          api: room,
          jobs,
          role: account.role,
          onOpen: pick,
          onClose: () => assist(false),
        }
      : null;
  // Keep the receiver in the same slot while changing routes. Only the
  // inbox button moves off screen when opening a job or staff conversation.
  const [openCount, openNotifications] = useState(0);
  const unreadCount = alerts.filter((a) => !readIds.has(a.message_id)).length;
  const lastStaffAlert = alerts.find((a) => a.kind === "staff")?.id;
  const previousStaffAlert = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (
      lastStaffAlert &&
      lastStaffAlert !== previousStaffAlert.current &&
      !staffMode &&
      !job &&
      tab === "Chats"
    )
      invalidate((n) => n + 1);
    previousStaffAlert.current = lastStaffAlert;
  }, [lastStaffAlert, staffMode, job, tab]);
  const notifications = integration && (
    <integration.Notifications
      api={integration.api}
      inbox={
        tab === "Chats" && !job && !staffMode && !assistant && !sheet && !adding
      }
      activeThread={activeThread}
      destinations={destinations}
      openCount={openCount}
      onAlerts={setAlerts}
      readIds={readIds}
      hidden={!!sheet || adding}
      open={go}
    />
  );
  if (assistant && tools)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: navy }}>
        <StatusBar barStyle="light-content" />
        {notifications}
        <View style={{ flex: 1, backgroundColor: "white" }}>
          <FieldAssistant {...tools} />
        </View>
      </SafeAreaView>
    );
  if (staff && staffMode)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: "#101319" }}>
        <StatusBar barStyle="light-content" />
        {notifications}
        <View style={{ flex: 1 }}>
          <StaffChat
            api={staff}
            messaging={messaging}
            exitGuard={exitGuard}
            onClose={() => guarded(() => staffOpen(null))}
            composing={staffMode.create}
            initialId={staffMode.id}
            inboxThread={directory.find((t) => t.id === staffMode.id)}
          />
        </View>
      </SafeAreaView>
    );

  const chat = tab === "Chats",
    canStaff = !!staff && availability === "ready";
  const options =
    chat && room
      ? [
          "All",
          "Unread",
          "Jobs",
          ...(canStaff ? ["Direct", "Groups"] : []),
          "Pinned",
          "Favourites",
          "Archived",
        ]
      : filters;
  const active = options.includes(filter) ? filter : "All";
  const items = jobs.map((j) => {
    const key = jobKey(j),
      local = posted[key],
      note = threads[key]?.messages.at(-1);
    const latest = note
      ? { content: note.text, created_at: "" }
      : local &&
          (!j.latest ||
            Date.parse(local.created_at) > Date.parse(j.latest.created_at))
        ? local
        : j.latest;
    return jobItem({ ...j, latest });
  });
  if (chat && canStaff) items.push(...directory.map(teamItem));
  const displayPrefs = { ...prefs };
  for (const a of alerts) {
    if (readIds.has(a.message_id)) continue;
    const id = a.kind === "staff" ? "staff:" + a.thread_id : a.thread_id;
    displayPrefs[id] = { ...displayPrefs[id], unread: true };
    // A fresh alert can beat the directory. Do not show yesterday’s message
    // as today's activity or fetch the entire job workspace just for a badge.
    const item = items.find((i) => i.id === id);
    if (item && Date.parse(a.created_at) > (Date.parse(item.activity) || 0)) {
      item.activity = a.created_at;
      item.snippet =
        a.event === "mention"
          ? "Mentioned you"
          : a.event === "reply"
            ? "New reply"
            : "New message";
    }
  }
  const filtered = items.filter((i) => {
    const j = i.job;
    if (chat && !!prefs[i.id]?.archived !== (active === "Archived"))
      return false;
    const matches =
      active === "All" ||
      active === "Archived" ||
      (active === "Favourites" && prefs[i.id]?.favourite) ||
      (active === "Unread" && isUnread(i, displayPrefs[i.id])) ||
      (active === "Pinned" && prefs[i.id]?.pinned) ||
      (active === "Jobs" && j) ||
      (active === "Groups" && i.kind === "Group") ||
      (active === "Direct" && i.kind === "Direct") ||
      (j &&
        (active === "Active"
          ? ["in_progress", "assigned"].includes(j.status)
          : label(j) === active));
    return (
      matches &&
      [
        i.title,
        i.subtitle,
        j?.property_address,
        i.snippet,
        ...(i.staff?.participants.map((p) => p.name) || []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  if (tab === "Schedule")
    filtered.sort((a, b) =>
      (a.job?.scheduled_date || "9999").localeCompare(
        b.job?.scheduled_date || "9999",
      ),
    );
  if (chat)
    filtered.sort(
      (a, b) =>
        Number(!!prefs[b.id]?.pinned) - Number(!!prefs[a.id]?.pinned) ||
        (priority.indexOf(a.id) + 1 || Infinity) -
          (priority.indexOf(b.id) + 1 || Infinity) ||
        (Date.parse(b.activity) || 0) - (Date.parse(a.activity) || 0),
    );
  const matches = (name: string) =>
    name.toLowerCase().includes(more.toLowerCase().trim());
  function navigate(next: Tab) {
    if (next === "More" && room) {
      find("");
      expand(true);
    } else
      guarded(() => {
        open(null);
        show(false);
        direct(false);
        switchTab(next);
      });
  }
  type Tile = {
    name: string;
    icon: typeof Users;
    run: () => void;
    words?: string;
  };
  function section(title: string, tiles: Tile[], pinned = false) {
    const visible = tiles.filter((t) =>
      matches(t.name + " " + (t.words || "")),
    );
    if (!visible.length) return null;
    return (
      <View
        style={{
          gap: 14,
          paddingVertical: 17,
          borderBottomWidth: 1,
          borderColor: "#e4eaf2",
        }}
      >
        <View style={[s.row, { minHeight: 20, gap: 7 }]}>
          {pinned && <Pin color="#c73719" size={16} />}
          <Text style={[s.title, { fontSize: 16 }]}>{title}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 16 }}>
          {visible.map(({ name, icon: Icon, run }) => (
            <Pressable
              key={name}
              accessibilityRole="button"
              accessibilityLabel={name}
              onPress={() => {
                expand(false);
                guarded(() => {
                  if (job) {
                    open(null);
                    show(false);
                    direct(false);
                  }
                  run();
                });
              }}
              style={({ pressed }) => ({
                alignItems: "center",
                width: "25%",
                gap: 7,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View
                style={{
                  width: 46,
                  height: 46,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 11,
                  backgroundColor: pinned ? navy : "#f0f4fa",
                }}
              >
                {name === "Assistant" ? (
                  <Image
                    source={require("./mark.png")}
                    style={{ width: 25, height: 25 }}
                  />
                ) : name === "Jobs" ||
                  name === "Chats" ||
                  name === "Schedule" ||
                  name === "Team" ||
                  name.endsWith(" jobs") ? (
                  <KIcon
                    name={
                      name === "Team"
                        ? "Group"
                        : name === "Chats" || name === "Schedule"
                          ? name
                          : "Jobs"
                    }
                    color={pinned ? "white" : navy}
                  />
                ) : (
                  <Icon
                    color={
                      pinned ? "white" : name === "Sign out" ? "#bd311b" : blue
                    }
                    size={23}
                    strokeWidth={1.9}
                  />
                )}
              </View>
              <Text
                style={{
                  color: navy,
                  fontSize: 12,
                  fontWeight: "500",
                  textAlign: "center",
                }}
              >
                {name}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }
  const menu = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{
        backgroundColor: "white",
        flexGrow: 0,
        maxHeight: "94%",
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
      }}
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingBottom: sheet ? 50 : 106,
      }}
    >
      {sheet && (
        <>
          <View
            style={{
              marginTop: 8,
              backgroundColor: "#c3cedf",
              height: 4,
              width: 38,
              borderRadius: 4,
              alignSelf: "center",
            }}
          />
          <View style={[s.row, { minHeight: 68 }]}>
            <Image
              source={require("./mark.png")}
              style={{ width: 25, height: 25 }}
            />
            <Text
              style={{
                color: navy,
                marginLeft: -8,
                fontSize: 20,
                letterSpacing: 1,
              }}
            >
              Kirei<Text style={{ fontWeight: "700" }}>HQ</Text>
            </Text>
            <Text
              numberOfLines={1}
              style={[s.sub, { flex: 1, textAlign: "right", fontSize: 12 }]}
            >
              {account?.name}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close menu"
              hitSlop={12}
              onPress={() => expand(false)}
            >
              <X color={navy} />
            </Pressable>
          </View>
        </>
      )}
      <Find query={more} change={find} hint="Search all features" />
      {matches("My profile picture photo avatar") && profile}
      {section(
        "Shortcuts",
        [
          { name: "Chats", icon: MessageSquare, run: () => switchTab("Chats") },
          {
            name: "Jobs",
            icon: BriefcaseBusiness,
            run: () => switchTab("Jobs"),
          },
          {
            name: "Schedule",
            icon: CalendarDays,
            run: () => switchTab("Schedule"),
          },
          ...(room && created && account && account.role !== "viewer"
            ? [
                {
                  name: "Add new",
                  icon: Plus,
                  run: () => add(true),
                  words: "create job task",
                },
              ]
            : []),
        ],
        true,
      )}
      {section("Workspace", [
        ...(tools
          ? [
              {
                name: "Assistant",
                icon: LayoutGrid,
                run: () => assist(true),
                words: "Kirei tasks materials",
              },
            ]
          : []),
        ...(canStaff
          ? [
              {
                name: "Team",
                icon: Users,
                run: () => staffOpen({}),
                words: "direct group staff messages",
              },
            ]
          : []),
        ...["Active", "Draft", "Completed"].map((f) => ({
          name: f + " jobs",
          icon: f === "Completed" ? CheckSquare : BriefcaseBusiness,
          run: () => {
            offsets.current.Jobs = 0;
            save({ ...preferences, Jobs: { query: "", filter: f } });
            switchTab("Jobs");
          },
        })),
      ])}
      {staff &&
        !canStaff &&
        matches("Team staff conversations direct groups") && (
          <Pressable
            disabled={availability !== "error"}
            onPress={() => invalidate((n) => n + 1)}
          >
            <Text style={[s.sub, { paddingTop: 10 }]}>
              {availability === "unavailable"
                ? "Team messaging isn’t enabled on this server."
                : availability === "error"
                  ? "Couldn’t load team chats. Tap to retry."
                  : "Checking team chat access…"}
            </Text>
          </Pressable>
        )}
      {section("Account", [
        ...(switchBusiness
          ? [
              {
                name: "Switch business",
                icon: ArrowLeftRight,
                run: switchBusiness,
              },
            ]
          : []),
        ...(refresh
          ? [{ name: "Refresh", icon: RefreshCw, run: refresh }]
          : []),
        ...(close
          ? [
              {
                name: "Sign out",
                icon: LogOut,
                run: () =>
                  Alert.alert(
                    "Sign out of Kirei?",
                    integration
                      ? "Saved chat drafts and waiting texts stay on this device for this account. Unsent attachments and unfinished forms will be cleared."
                      : "Your connection and unsaved drafts will be cleared.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Sign out",
                        style: "destructive",
                        onPress: close,
                      },
                    ],
                  ),
              },
            ]
          : []),
      ])}
      {account && (
        <View style={[s.row, { paddingVertical: 12 }]}>
          <BusinessLogo business={account} />
          <View style={{ flex: 1 }}>
            <Text style={s.title}>{account.name}</Text>
            <Text style={[s.sub, { textTransform: "capitalize" }]}>
              {account.role}
              {account.role === "worker" ? " · Assigned jobs only" : ""}
            </Text>
          </View>
        </View>
      )}
      <Text style={[s.sub, { fontSize: 12 }]}>
        Kirei Field {release.version} ({release.build}) ·{" "}
        {jobs.length === 200 ? "Latest 200" : jobs.length} work orders{"\n"}
        {busy ? "Refreshing…" : new Date(asOf).toLocaleString("en-AU")}
        {"\n"}
        {room
          ? integration
            ? "Job updates and tasks are shared company records. Saved chat drafts stay private on this device."
            : "Job updates and tasks are shared company records."
          : "Private notes are cleared on lock."}
      </Text>
    </ScrollView>
  );
  const jobHeader = (controls?: {
    onView: () => void;
    onRefresh: () => void;
    busy: boolean;
  }) =>
    job ? (
      inChat ? (
        <GlassHeader
          title={job.title || job.number}
          audience={room ? "Company · Job chat" : "Private notes"}
          avatar={<Avatar item={jobItem(job)} size={34} />}
          backLabel={details && !fromList ? "Back to notes" : "Back to " + tab}
          onBack={() => guarded(back)}
          titleLabel="View job"
          onTitle={() =>
            controls ? controls.onView() : guarded(() => show(true))
          }
          titleDisabled={!!controls?.busy}
          refreshLabel="Refresh job"
          onRefresh={controls?.onRefresh}
          loading={controls?.busy}
        />
      ) : (
        <View
          style={[
            s.row,
            {
              backgroundColor: navy,
              paddingHorizontal: 8,
              paddingVertical: 5,
              minHeight: 56,
              gap: 9,
            },
          ]}
        >
          <Pressable
            accessibilityLabel={
              details && !fromList ? "Back to notes" : "Back to " + tab
            }
            accessibilityRole="button"
            style={{
              width: 44,
              height: 44,
              justifyContent: "center",
              alignItems: "center",
            }}
            onPress={() => guarded(back)}
          >
            <ChevronLeft color="#ffffff" size={25} />
          </Pressable>
          <Avatar item={jobItem(job)} size={36} />
          <Pressable
            style={{
              flex: 1,
              minWidth: 0,
              gap: 2,
              minHeight: 44,
              justifyContent: "center",
            }}
            accessibilityRole="button"
            accessibilityLabel="View job"
            disabled={!!controls?.busy}
            onPress={() =>
              controls ? controls.onView() : guarded(() => show(true))
            }
          >
            <Text style={s.chatTitle} numberOfLines={1}>
              {job.title || job.number}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 11, color: "#bacbe2" }}>
              {job.property_address || [job.number, label(job)].join(" · ")}
            </Text>
          </Pressable>
          {controls && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh job"
              disabled={controls.busy}
              onPress={controls.onRefresh}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {controls.busy ? (
                <ActivityIndicator color="#b9d4ff" />
              ) : (
                <RefreshCw size={19} color="#b9d4ff" />
              )}
            </Pressable>
          )}
          {account && <BusinessLogo business={account} size={32} />}
        </View>
      )
    ) : null;
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{
        flex: 1,
        backgroundColor:
          job && inChat ? "#101319" : !job && chat ? charcoal : navy,
      }}
    >
      <StatusBar barStyle="light-content" />
      {notifications}
      <SafeAreaView
        edges={["bottom"]}
        style={{
          flex: 1,
          backgroundColor: !job && chat ? charcoal : "#E8EFF8",
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: !job && chat ? charcoal : "#E8EFF8",
          }}
        >
          {job ? (
            Room && room && job.id ? null : (
              jobHeader()
            )
          ) : (
            <View
              style={[
                s.row,
                {
                  backgroundColor: chat ? charcoal : navy,
                  paddingHorizontal: chat ? 16 : 12,
                  minHeight: 58,
                  alignItems: "center",
                  paddingVertical: 5,
                },
              ]}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                {account && (
                  <Pressable
                    accessibilityLabel={
                      switchBusiness
                        ? "Switch business from " + account.name
                        : "Business profile"
                    }
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={switchBusiness ?? (() => navigate("More"))}
                    style={({ pressed }) => [
                      s.businessSwitch,
                      chat && s.glassSwitch,
                      chat && compact && { gap: 4, paddingRight: 7 },
                      pressed && { opacity: 0.55 },
                    ]}
                  >
                    <BusinessLogo
                      business={account}
                      size={chat ? (compact ? 26 : 32) : 36}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      {!chat && (
                        <Text accessibilityRole="header" style={s.largeTitle}>
                          {tab}
                        </Text>
                      )}
                      <Text
                        style={[
                          s.company,
                          chat && s.businessName,
                          chat && compact && { fontSize: 13 },
                        ]}
                        numberOfLines={1}
                      >
                        {account.name}
                      </Text>
                    </View>
                    <ChevronDown color="#bacbe2" size={15} />
                  </Pressable>
                )}
                {!account && !chat && (
                  <Text accessibilityRole="header" style={s.largeTitle}>
                    {tab}
                  </Text>
                )}
              </View>
              {integration && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    "Message notifications, " + unreadCount + " unread"
                  }
                  style={({ pressed }) => [
                    s.bell,
                    chat && s.glassFace,
                    pressed && { opacity: 0.67 },
                  ]}
                  onPress={() => openNotifications((n) => n + 1)}
                >
                  <Bell
                    size={21}
                    color={chat ? "#fafaff" : "#dbe8ff"}
                    strokeWidth={1.9}
                  />
                  {unreadCount > 0 && (
                    <View style={s.badge}>
                      <Text
                        style={{
                          color: "white",
                          fontSize: 11,
                          fontWeight: "700",
                        }}
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </Text>
                    </View>
                  )}
                </Pressable>
              )}
              {room && created && account && account.role !== "viewer" && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add new"
                  onPress={() => add(true)}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    shadowColor: "#b52414",
                    shadowOpacity: 0.18,
                    shadowRadius: 7,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 3,
                    backgroundColor: pressed ? "#cf321c" : "#ff4329",
                    borderWidth: 1,
                    borderColor: "#ffffff32",
                    alignItems: "center",
                    justifyContent: "center",
                  })}
                >
                  <Plus color="white" size={26} />
                </Pressable>
              )}
            </View>
          )}
          {!job && chat && (
            <Text accessibilityRole="header" style={s.inboxTitle}>
              Chats
            </Text>
          )}
          {!job && tab === "More" ? (
            menu
          ) : !job && tab === "Schedule" && tools ? (
            <Planner {...tools} />
          ) : !job ? (
            <Inbox
              key={tab}
              data={filtered}
              chat={chat}
              privateNotes={!room}
              canStaff={canStaff}
              worker={account?.role === "worker"}
              manager={account?.role === "owner" || account?.role === "admin"}
              prefs={displayPrefs}
              save={(key, patch) => {
                if (!integration || patch.unread !== false)
                  return change(key, patch);
                const target: Target = key.startsWith("staff:")
                  ? { kind: "staff", id: key.slice(6) }
                  : { kind: "job", id: key };
                const ids = alerts
                  .filter(
                    (a) =>
                      a.kind === target.kind &&
                      a.thread_id === target.id &&
                      !readIds.has(a.message_id),
                  )
                  .map((a) => a.message_id);
                change(key, patch);
                if (ids.length)
                  void integration.api
                    .read(target, ids)
                    .then(() => read(ids))
                    .catch(() =>
                      Alert.alert(
                        "Couldn’t mark chat as read",
                        "Refresh and try again.",
                      ),
                    );
              }}
              onOpen={visit}
              assistant={tools ? () => assist(true) : undefined}
              filters={options}
              filter={active}
              select={select}
              query={query}
              search={search}
              offset={offsets.current[tab]}
              scroll={(v) => {
                offsets.current[tab] = v;
              }}
              busy={busy}
              refresh={refresh}
            />
          ) : Room && room && job.id ? (
            <Room
              key={job.id}
              jobId={job.id}
              api={room}
              messaging={messaging}
              initial={mode}
              initialOrder={
                orderFromChat?.job === job.id ? orderFromChat.text : undefined
              }
              renderHeader={jobHeader}
              exitGuard={exitGuard}
              onSection={setInChat}
              onJobChange={({ status, property_address, scheduled_date }) => {
                const key = jobKey(job);
                update((old) => ({
                  ...old,
                  [key]: { status, property_address, scheduled_date },
                }));
              }}
              onUpdate={(content, created_at) => {
                const key = jobKey(job);
                setPosted((old) => ({
                  ...old,
                  [key]: { content, created_at },
                }));
                change(key, { seen: created_at, unread: false });
              }}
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
                Field test · {thread.messages.length} private notes. This
                preview excludes customer details and cannot change the work
                order.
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
              updateDraft={(d) =>
                patch((t) => ({ draft: { ...t.draft, ...d } }))
              }
            />
          )}
          {adding &&
            room &&
            created &&
            account &&
            account.role !== "viewer" && (
              <QuickAdd
                role={account.role}
                business={account.name}
                jobs={jobs}
                onStaff={
                  canStaff && staff?.canWrite
                    ? () => {
                        add(false);
                        staffOpen({ create: true });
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
          {sheet && (
            <PrivateSheet
              preservePicker
              visible
              transparent
              animationType="slide"
              onRequestClose={() => expand(false)}
            >
              <View
                style={{
                  flex: 1,
                  justifyContent: "flex-end",
                  backgroundColor: "#08152677",
                }}
              >
                <Pressable
                  style={StyleSheet.absoluteFillObject}
                  accessibilityLabel="Dismiss menu"
                  onPress={() => expand(false)}
                />
                {menu}
              </View>
            </PrivateSheet>
          )}
          {(!job || (room && !inChat)) && (
            <Navigation active={job ? "Jobs" : tab} onChange={navigate} />
          )}
        </View>
      </SafeAreaView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  company: {
    fontWeight: "600",
    fontSize: 11,
    letterSpacing: -0.1,
    color: "#bacbe2",
    flexShrink: 1,
  },
  inboxTitle: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.85,
    color: "#fafafa",
    marginHorizontal: 17,
    marginTop: 3,
    marginBottom: 4,
  },
  glassFace: {
    backgroundColor: "#252527",
    borderColor: "#ffffff22",
    borderTopColor: "#ffffff40",
    borderWidth: 1,
  },
  glassSwitch: {
    backgroundColor: "#232325",
    borderWidth: 1,
    borderColor: "#ffffff1c",
    borderTopColor: "#ffffff39",
    borderRadius: 24,
    paddingLeft: 5,
    paddingRight: 11,
    gap: 8,
  },
  businessName: { fontSize: 14, fontWeight: "600", color: "#f7f7fb" },
  businessSwitch: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  largeTitle: {
    fontSize: 18,
    letterSpacing: -0.3,
    fontWeight: "700",
    lineHeight: 22,
    color: "#ffffff",
  },
  chatTitle: {
    fontWeight: "600",
    fontSize: 16,
    letterSpacing: -0.2,
    color: "#ffffff",
  },
  bell: {
    backgroundColor: "#243b5c",
    borderRadius: 22,
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  badge: {
    position: "absolute",
    right: 0,
    top: 0,
    paddingHorizontal: 5,
    borderRadius: 12,
    backgroundColor: "#df2815",
    minWidth: 18,
    height: 19,
    alignItems: "center",
    justifyContent: "center",
  },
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
