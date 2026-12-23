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
  Direct: ["#3c5271", "#ebf0f6"],
  Group: [red, "#ffebe5"],
};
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
    <>
      <View
        style={{
          backgroundColor: "white",
          paddingHorizontal: 12,
          paddingVertical: 10,
          gap: 10,
        }}
      >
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
                  backgroundColor: f === filter ? navy : "#f1f4f6",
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
          padding: 12,
          paddingTop: 10,
          gap: 9,
          paddingBottom: 18,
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
                  backgroundColor: "#e3edff",
                  borderRadius: 12,
                  minHeight: 48,
                  paddingHorizontal: 14,
                  gap: 9,
                },
              ]}
            >
              <Image
                source={require("./mark.png")}
                style={{ width: 26, height: 26 }}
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
            <View style={[s.tile, { backgroundColor: p?.color || "white" }]}>
              <Pressable
                accessibilityRole="button"
                onLongPress={() => choose(i.id)}
                onPress={() => onOpen(i, chat ? "Chat" : "Overview")}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 11,
                    padding: 11,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <View>
                  <Avatar item={i} />
                  {unread && <View accessibilityLabel="Unread" style={s.dot} />}
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={[s.row, { paddingRight: 30 }]}>
                    <Text
                      numberOfLines={1}
                      style={[s.title, { flexShrink: 1 }]}
                    >
                      {i.title}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "600",
                        color: ink,
                        backgroundColor: bg,
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        borderRadius: 4,
                      }}
                    >
                      {i.kind}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={s.meta}>
                    {i.subtitle}
                  </Text>
                  {job && (job.property_address || job.scheduled_date) && (
                    <View style={s.row}>
                      {!!job.property_address && (
                        <>
                          <MapPin size={13} color={blue} />
                          <Text
                            numberOfLines={1}
                            style={[s.meta, { flexShrink: 1 }]}
                          >
                            {job.property_address}
                          </Text>
                        </>
                      )}
                      {!!job.scheduled_date && (
                        <>
                          <CalendarDays size={13} color={blue} />
                          <Text style={s.meta}>
                            {stamp(job.scheduled_date + "T12:00:00", false)}
                          </Text>
                        </>
                      )}
                    </View>
                  )}
                  {chat && (
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 15,
                        lineHeight: 21,
                        marginVertical: 1,
                        fontWeight: unread ? "800" : "500",
                        color: i.snippet ? navy : muted,
                      }}
                    >
                      {i.snippet ||
                        (privateNotes
                          ? "No private notes"
                          : job
                            ? "No job updates yet"
                            : "No messages yet")}
                    </Text>
                  )}
                  {!!i.created && (
                    <View style={s.row}>
                      <Text numberOfLines={1} style={[s.foot, { flex: 1 }]}>
                        Created {stamp(i.created)}
                      </Text>
                      {p?.pinned && <Pin color={muted} size={12} />}
                      {!!i.snippet && (
                        <Text style={s.foot}>{stamp(i.activity, true)}</Text>
                      )}
                    </View>
                  )}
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
                      right: 0,
                      top: 0,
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
                      selected: (pref.color || tints[0]) === color,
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
                    {(pref.color || tints[0]) === color && (
                      <Check size={21} color={navy} />
                    )}
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>
        </PrivateSheet>
      )}
    </>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  center: { alignItems: "center", justifyContent: "center" },
  search: {
    backgroundColor: "#f1f4f7",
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
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#16233910",
    shadowRadius: 2,
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 1 },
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
