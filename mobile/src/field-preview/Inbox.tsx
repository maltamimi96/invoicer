import { PrivateSheet } from "./ScreenSafety";
import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  Image,
  StyleSheet,
  ScrollView,
} from "react-native";
import {
  CalendarDays,
  ChevronRight,
  Ellipsis,
  MapPin,
  Pin,
  Search,
  Users,
  X,
  Check,
  MessageSquare,
  ClipboardCheck,
  Package,
  BriefcaseBusiness,
  Mail,
} from "lucide-react-native";
import type { StaffThread } from "../../field-preview/staff";
import type { AccountData } from "../../field-preview/access";

export type Job = Partial<AccountData["jobs"][number]> &
  Pick<AccountData["jobs"][number], "number" | "status" | "scheduled_date">;
export type Mode = "Chat" | "Task" | "Overview" | "Tasks" | "Materials";
export type Item = {
  id: string;
  title: string;
  kind: "Job" | "Direct" | "Group";
  activity: string;
  created?: string;
  snippet: string;
  subtitle: string;
  job?: Job;
  staff?: StaffThread;
};
export type Pref = {
  color?: string;
  pinned?: boolean;
  unread?: boolean;
  seen?: string;
};
export const status = (j: Job) =>
  j.status.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const navy = "#162339",
  blue = "#194ac3",
  muted = "#475f80",
  red = "#bb3019";
const tints = ["#ffffff", "#e2edff", "#ffebe5", "#e1f5ee", "#f3ebff"];
const tones = {
  Job: [blue, "#e5efff"],
  Direct: ["#12665e", "#def3ed"],
  Group: [red, "#ffebe5"],
};
const surfaces = { Job: "#f7faff", Group: "#fff7f3", Direct: "#f3fbf8" };
function stamp(date?: string, time = false) {
  if (!date) return "";
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return "";
  if (time && d.toDateString() === new Date().toDateString())
    return d.toLocaleTimeString("en-AU", {
      hour: "numeric",
      minute: "2-digit",
    });
  return d.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    ...(!time ? { year: "numeric" } : {}),
  });
}
export function jobItem(job: Job): Item {
  const title = job.title?.trim() || job.number;
  return {
    job,
    id: job.id || job.number,
    kind: "Job",
    title,
    subtitle: [title !== job.number ? job.number : null, status(job)]
      .filter(Boolean)
      .join(" · "),
    snippet: job.latest?.content || "",
    created: job.created_at,
    activity: job.latest?.created_at || job.created_at || "",
  };
}
export function teamItem(staff: StaffThread): Item {
  return {
    staff,
    id: "staff:" + staff.id,
    kind: staff.kind === "direct" ? "Direct" : "Group",
    title: staff.title,
    subtitle:
      staff.kind === "direct"
        ? "Private conversation"
        : staff.participants.length + " members",
    snippet: staff.latest?.body || "",
    created: staff.created_at,
    activity: staff.latest?.created_at || staff.updated_at,
  };
}
export function Avatar({ item, size = 48 }: { item: Item; size?: number }) {
  const shape = {
    width: size,
    height: size,
    borderRadius: item.kind === "Direct" ? size : 11,
  };
  if (item.job)
    return (
      <Image
        accessible={false}
        source={require("./roof.png")}
        style={shape}
        resizeMode="cover"
      />
    );
  return (
    <View style={[shape, s.center, { backgroundColor: tones[item.kind][1] }]}>
      {item.staff?.kind === "group" ? (
        <Users size={23} color={red} />
      ) : (
        <Text
          style={{ fontSize: 16, fontWeight: "700", color: tones.Direct[0] }}
        >
          {item.title
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((x) => x[0])
            .join("")
            .toUpperCase()}
        </Text>
      )}
    </View>
  );
}
export function Find({
  query,
  change,
  hint,
}: {
  query: string;
  change: (v: string) => void;
  hint: string;
}) {
  return (
    <View style={[s.row, s.search]}>
      <Search size={17} color={muted} />
      <TextInput
        accessibilityLabel={hint}
        style={{
          flex: 1,
          minWidth: 0,
          color: navy,
          fontSize: 16,
          paddingVertical: 0,
          minHeight: 44,
        }}
        value={query}
        onChangeText={change}
        placeholder={hint}
        placeholderTextColor={muted}
        returnKeyType="search"
      />
      {!!query && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={10}
          onPress={() => change("")}
        >
          <X size={18} color={navy} />
        </Pressable>
      )}
    </View>
  );
}
export function isUnread(item: Item, p?: Pref) {
  return !!(
    p?.unread ||
    (item.snippet && p?.seen && Date.parse(item.activity) > Date.parse(p.seen))
  );
}
type Options = {
  data: Item[];
  chat: boolean;
  privateNotes: boolean;
  worker: boolean;
  manager: boolean;
  canStaff: boolean;
  prefs: Record<string, Pref>;
  save: (id: string, p: Pref) => void;
  onOpen: (item: Item, mode: Mode) => void;
  assistant?: () => void;
  filters: string[];
  filter: string;
  select: (f: string) => void;
  query: string;
  search: (q: string) => void;
  offset: number;
  scroll: (offset: number) => void;
  busy?: boolean;
  refresh?: () => void;
};
export function Inbox({
  data,
  chat,
  privateNotes,
  worker,
  manager,
  canStaff,
  prefs,
  save,
  onOpen,
  assistant,
  filters,
  filter,
  select,
  query,
  search,
  offset,
  scroll,
  busy,
  refresh,
}: Options) {
  const [chosen, choose] = useState("");
  const current = data.find((i) => i.id === chosen);
  const pref = prefs[chosen] || {};
  const hint = privateNotes
    ? "Search work order number"
    : chat
      ? "Search chats or jobs"
      : "Search jobs or addresses";
  const list = React.useRef<FlatList<Item>>(null);
  const reset = () =>
    list.current?.scrollToOffset({ offset: 0, animated: false });
  const close = () => choose("");
  function action(icon: React.ReactNode, label: string, fn: () => void) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          close();
          fn();
        }}
        style={[s.row, { gap: 12, minHeight: 48 }]}
      >
        {icon}
        <Text style={[s.title, { flex: 1 }]}>{label}</Text>
        <ChevronRight color={muted} size={16} />
      </Pressable>
    );
  }
  return (
    <View style={s.inbox}>
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFillObject}
      >
        <View style={s.backdropBlue} />
        <View style={s.backdropTeal} />
      </View>
      <View style={s.toolbar}>
        <Find
          query={query}
          change={(v) => {
            reset();
            search(v);
          }}
          hint={hint}
        />
        <ScrollView
          style={{ flexGrow: 0 }}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, gap: 5 }}
        >
          {filters.map((f) => (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityState={{ selected: f === filter }}
              onPress={() => {
                reset();
                select(f);
              }}
              style={[
                s.center,
                {
                  flexGrow: 1,
                  minHeight: 44,
                  paddingHorizontal: 9,
                  borderRadius: 10,
                  backgroundColor: f === filter ? navy : "#ffffff",
                  borderWidth: 1,
                  borderColor: f === filter ? navy : "#dce5f0",
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: f === filter ? "white" : "#455b73",
                }}
              >
                {f}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <FlatList
        ref={list}
        style={{ flex: 1 }}
        data={data}
        onRefresh={refresh}
        refreshing={!!busy}
        contentOffset={{ x: 0, y: offset }}
        onScroll={(e) => scroll(Math.max(e.nativeEvent.contentOffset.y, 0))}
        scrollEventThrottle={100}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{
          padding: 14,
          paddingTop: 12,
          gap: 14,
          paddingBottom: 24,
        }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          chat && assistant ? (
            <Pressable
              accessibilityRole="button"
              onPress={assistant}
              style={[
                s.row,
                {
                  backgroundColor: "#e5eeff",
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: "#cad9f5",
                  minHeight: 60,
                  paddingHorizontal: 15,
                  gap: 12,
                },
              ]}
            >
              <Image
                source={require("./mark.png")}
                style={{ width: 32, height: 32 }}
              />
              <Text
                style={{
                  color: "#143e9e",
                  fontWeight: "700",
                  fontSize: 15,
                  flex: 1,
                }}
              >
                Kirei Assistant
              </Text>
              <ChevronRight size={17} color={muted} />
            </Pressable>
          ) : null
        }
        ListEmptyComponent={
          <View style={{ padding: 20, gap: 8 }}>
            <Text style={s.title}>
              {query
                ? "No matches"
                : filter === "Unread"
                  ? "You’re caught up"
                  : filter === "Pinned"
                    ? "No pinned chats"
                    : worker && filter === "All"
                      ? "No assigned jobs"
                      : "No " +
                        (filter === "Groups"
                          ? "groups"
                          : filter === "Direct"
                            ? "direct chats"
                            : "matching jobs")}
            </Text>
            <Text style={s.meta}>
              {query
                ? "Try another name, job number or address."
                : filter === "Unread"
                  ? "New messages in chats you open here appear during this session."
                  : filter === "Pinned"
                    ? "Hold a chat to pin it."
                    : worker
                      ? "Ask your manager to check your assignments."
                      : canStaff && chat
                        ? "Use + to start a conversation."
                        : "Pull down to refresh."}
            </Text>
          </View>
        }
        renderItem={({ item: i }) => {
          const p = prefs[i.id],
            unread = chat && isUnread(i, p),
            job = i.job,
            [ink, bg] = tones[i.kind];
          return (
            <View
              style={[
                s.tile,
                {
                  backgroundColor: p?.color || surfaces[i.kind],
                  borderLeftColor: ink,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                onLongPress={() => choose(i.id)}
                onPress={() => onOpen(i, chat ? "Chat" : "Overview")}
                style={({ pressed }) => [
                  s.cardBody,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <View style={s.cardHeader}>
                  <View>
                    <Avatar item={i} size={56} />
                    {unread && (
                      <View accessibilityLabel="Unread" style={s.dot} />
                    )}
                  </View>
                  <View style={s.cardHeading}>
                    <View
                      style={[
                        s.row,
                        {
                          flexWrap: "wrap",
                          paddingRight: privateNotes ? 0 : 24,
                        },
                      ]}
                    >
                      <Text
                        style={[s.kind, { color: ink, backgroundColor: bg }]}
                      >
                        {i.kind}
                      </Text>
                      {p?.pinned && (
                        <View style={s.row}>
                          <Pin color={ink} size={11} />
                          <Text style={[s.pinLabel, { color: ink }]}>
                            Pinned
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text numberOfLines={2} style={s.cardTitle}>
                      {i.title}
                    </Text>
                    {!!i.subtitle && (
                      <Text numberOfLines={2} style={s.meta}>
                        {i.subtitle}
                      </Text>
                    )}
                  </View>
                </View>
                {job && (job.property_address || job.scheduled_date) && (
                  <View style={s.details}>
                    {!!job.property_address && (
                      <View style={s.detailRow}>
                        <MapPin size={14} color={ink} />
                        <Text
                          numberOfLines={2}
                          style={[s.detailText, { flex: 1 }]}
                        >
                          {job.property_address}
                        </Text>
                      </View>
                    )}
                    {!!job.scheduled_date && (
                      <View style={s.detailRow}>
                        <CalendarDays size={14} color={ink} />
                        <Text style={s.detailText}>
                          Scheduled{" "}
                          {stamp(
                            job.scheduled_date.length === 10
                              ? job.scheduled_date + "T12:00:00"
                              : job.scheduled_date,
                            false,
                          )}
                        </Text>
                      </View>
                    )}
                  </View>
                )}
                {!!i.staff?.participants.length && (
                  <View style={s.detailRow}>
                    <Users size={14} color={ink} />
                    <Text numberOfLines={2} style={[s.detailText, { flex: 1 }]}>
                      {i.staff.participants
                        .map((person) => person.name)
                        .join(" · ")}
                    </Text>
                  </View>
                )}
                {chat && (
                  <View style={s.preview}>
                    <Text
                      numberOfLines={2}
                      style={[
                        s.previewText,
                        unread && s.unreadPreview,
                        !i.snippet && { color: muted },
                      ]}
                    >
                      {i.snippet ||
                        (privateNotes
                          ? "No private notes"
                          : job
                            ? "No job updates yet"
                            : "No messages yet")}
                    </Text>
                  </View>
                )}
                <View style={s.cardFooter}>
                  <View style={s.footerLeft}>
                    {unread && <Text style={s.unreadLabel}>Unread</Text>}
                    {!!i.created && (
                      <Text numberOfLines={1} style={s.foot}>
                        Created {stamp(i.created)}
                      </Text>
                    )}
                  </View>
                  {!!i.snippet && (
                    <Text style={s.activityTime}>
                      {stamp(i.activity, true)}
                    </Text>
                  )}
                  {!chat && <ChevronRight size={16} color={ink} />}
                </View>
              </Pressable>
              {!privateNotes && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Options for " + i.title}
                  onPress={() => choose(i.id)}
                  style={[
                    s.center,
                    {
                      position: "absolute",
                      right: 5,
                      top: 6,
                      width: 44,
                      height: 44,
                    },
                  ]}
                >
                  <Ellipsis size={20} color={muted} />
                </Pressable>
              )}
            </View>
          );
        }}
      />
      {current && (
        <PrivateSheet
          animationType="slide"
          transparent
          visible
          onRequestClose={close}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "#08132363",
              justifyContent: "flex-end",
            }}
          >
            <Pressable
              accessibilityLabel="Dismiss"
              onPress={close}
              style={StyleSheet.absoluteFillObject}
            />
            <ScrollView
              style={{
                flexGrow: 0,
                maxHeight: "88%",
                backgroundColor: "white",
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
              }}
              contentContainerStyle={{ padding: 20, paddingBottom: 42 }}
            >
              <View style={[s.row, { gap: 12, marginBottom: 10 }]}>
                <Avatar item={current} />
                <View style={{ flex: 1 }}>
                  <Text style={s.title}>{current.title}</Text>
                  <Text style={s.meta}>{current.subtitle}</Text>
                </View>
                <Pressable
                  accessibilityLabel="Close options"
                  accessibilityRole="button"
                  hitSlop={12}
                  onPress={close}
                >
                  <X color={navy} />
                </Pressable>
              </View>
              {action(
                <MessageSquare color={blue} size={20} />,
                "Open chat",
                () => onOpen(current, "Chat"),
              )}
              {current.job && (
                <>
                  {action(
                    <BriefcaseBusiness color={blue} size={20} />,
                    "View job",
                    () => onOpen(current, "Overview"),
                  )}
                  {action(
                    <ClipboardCheck color={blue} size={20} />,
                    "Tasks",
                    () => onOpen(current, "Tasks"),
                  )}
                  {manager &&
                    action(
                      <ClipboardCheck color={blue} size={20} />,
                      "Create task",
                      () => onOpen(current, "Task"),
                    )}
                  {action(<Package color={blue} size={20} />, "Materials", () =>
                    onOpen(current, "Materials"),
                  )}
                </>
              )}
              {action(
                <Pin color={blue} size={20} />,
                pref.pinned ? "Unpin chat" : "Pin chat",
                () => save(chosen, { pinned: !pref.pinned }),
              )}
              {action(
                <Mail color={blue} size={20} />,
                isUnread(current, pref) ? "Mark read" : "Mark unread",
                () =>
                  save(chosen, {
                    unread: !isUnread(current, pref),
                    seen: current.activity || new Date().toISOString(),
                  }),
              )}
              <Text style={[s.meta, { marginVertical: 9 }]}>
                Card colour · This session
              </Text>
              <View style={[s.row, { justifyContent: "space-between" }]}>
                {tints.map((color, index) => (
                  <Pressable
                    key={color}
                    accessibilityRole="button"
                    accessibilityLabel={
                      ["White", "Blue", "Red", "Green", "Purple"][index] +
                      " card"
                    }
                    accessibilityState={{
                      selected: pref.color === color,
                    }}
                    style={[
                      s.center,
                      {
                        width: 44,
                        height: 44,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: "#ccd8e8",
                        backgroundColor: color,
                      },
                    ]}
                    onPress={() => {
                      save(chosen, { color });
                      close();
                    }}
                  >
                    {pref.color === color && <Check size={21} color={navy} />}
                  </Pressable>
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Use default card colour"
                accessibilityState={{ selected: !pref.color }}
                onPress={() => {
                  save(chosen, { color: undefined });
                  close();
                }}
                style={[s.row, s.defaultColour]}
              >
                <View
                  style={[
                    s.defaultSwatch,
                    {
                      backgroundColor: surfaces[current.kind],
                      borderColor: tones[current.kind][0],
                    },
                  ]}
                />
                <Text style={[s.meta, { flex: 1 }]}>
                  Use default {current.kind.toLowerCase()} colour
                </Text>
                {!pref.color && (
                  <Check size={18} color={tones[current.kind][0]} />
                )}
              </Pressable>
            </ScrollView>
          </View>
        </PrivateSheet>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  inbox: { flex: 1, backgroundColor: "#edf2f8", overflow: "hidden" },
  backdropBlue: {
    position: "absolute",
    width: 360,
    height: 360,
    borderRadius: 180,
    top: -140,
    right: -140,
    backgroundColor: "#e0e9fa",
  },
  backdropTeal: {
    position: "absolute",
    width: 320,
    height: 420,
    borderRadius: 160,
    bottom: -120,
    left: -220,
    backgroundColor: "#e0eee9",
    transform: [{ rotate: "-18deg" }],
  },
  toolbar: {
    paddingHorizontal: 12,
    paddingTop: 13,
    paddingBottom: 12,
    gap: 11,
    backgroundColor: "#f5f8fc",
    borderBottomWidth: 1,
    borderBottomColor: "#dce5f0",
  },
  cardBody: {
    minHeight: 166,
    paddingHorizontal: 15,
    paddingVertical: 15,
    gap: 12,
  },
  cardHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  cardHeading: { flex: 1, minWidth: 0, gap: 5 },
  cardTitle: {
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: -0.35,
    fontWeight: "700",
    color: navy,
    paddingRight: 5,
  },
  kind: {
    fontSize: 10,
    lineHeight: 15,
    fontWeight: "700",
    letterSpacing: 0.2,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pinLabel: { fontSize: 10, fontWeight: "600" },
  details: { gap: 7 },
  detailRow: { flexDirection: "row", alignItems: "flex-start", gap: 7 },
  detailText: { fontSize: 12, lineHeight: 18, color: muted },
  preview: { paddingTop: 10, borderTopWidth: 1, borderTopColor: "#16233910" },
  previewText: { fontSize: 15, lineHeight: 22, fontWeight: "400", color: navy },
  unreadPreview: { fontWeight: "700" },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  footerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 7,
  },
  activityTime: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "600",
    color: muted,
  },
  unreadLabel: {
    color: red,
    backgroundColor: "#ffe8e1",
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 10,
    fontWeight: "700",
  },
  defaultColour: { minHeight: 48, paddingVertical: 9, gap: 9, marginTop: 10 },
  defaultSwatch: { width: 24, height: 24, borderRadius: 7, borderWidth: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  center: { alignItems: "center", justifyContent: "center" },
  search: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dce5f2",
    paddingHorizontal: 12,
    borderRadius: 14,
    marginHorizontal: 4,
    gap: 9,
  },
  title: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    letterSpacing: -0.35,
    color: navy,
  },
  meta: { fontSize: 12, lineHeight: 16, color: muted },
  foot: { fontSize: 11, lineHeight: 16, color: muted },
  tile: {
    borderRadius: 20,
    borderWidth: 1,
    borderLeftWidth: 3,
    borderColor: "#16233912",
    shadowRadius: 8,
    shadowOpacity: 0.045,
    shadowOffset: { width: 0, height: 3 },
    shadowColor: navy,
    elevation: 1,
  },
  dot: {
    position: "absolute",
    top: -3,
    right: -3,
    backgroundColor: red,
    width: 15,
    height: 15,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: "white",
  },
});
