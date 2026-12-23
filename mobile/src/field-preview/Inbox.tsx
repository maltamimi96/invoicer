import { usePortrait } from "./PortraitContext";
import Swipe from "./Swipe";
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
  Archive,
  Star,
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
  favourite?: boolean;
  archived?: boolean;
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
  Job: ["#0656e4", "#e5efff"],
  Direct: ["#007c6e", "#def3ed"],
  Group: ["#d32a12", "#ffebe5"],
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
export function PersonAvatar({
  person,
  size = 40,
}: {
  person: { id?: string; name: string; portrait?: string };
  size?: number;
}) {
  const [failed, error] = useState<string>();
  const shape = { width: size, height: size, borderRadius: size / 2 };
  const portrait = usePortrait(person.id, person.portrait);
  if (portrait && failed !== portrait)
    return (
      <Image
        source={{ uri: portrait }}
        accessible={false}
        style={shape}
        resizeMode="cover"
        onError={() => error(portrait)}
      />
    );
  return (
    <View style={[shape, s.center, { backgroundColor: tones.Direct[0] }]}>
      <Text style={{ fontSize: size * 0.36, fontWeight: "600", color: "#fff" }}>
        {person.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x[0])
          .join("")
          .toUpperCase()}
      </Text>
    </View>
  );
}
export function Avatar({
  item,
  size = 48,
  subdued = false,
}: {
  item: Item;
  size?: number;
  subdued?: boolean;
}) {
  const uri = item.job?.cover;
  const [error, failed] = useState<string>();
  const shape = {
    width: size,
    height: size,
    borderRadius: size / 2,
    backgroundColor: subdued
      ? item.kind === "Job"
        ? "#142746"
        : "#3a211f"
      : tones[item.kind][0],
  };
  if (item.kind === "Direct")
    return (
      <PersonAvatar
        person={{
          id: item.staff?.peerId,
          name: item.title,
          portrait: item.staff?.portrait,
        }}
        size={size}
      />
    );
  if (uri && uri !== error)
    return (
      <Image
        key={uri}
        accessible={false}
        source={{ uri }}
        resizeMode="cover"
        style={shape}
        onError={() => failed(uri)}
      />
    );
  return (
    <View style={[shape, s.center]}>
      {item.job ? (
        <BriefcaseBusiness
          size={size * 0.47}
          color={subdued ? "#7eb0ff" : "white"}
          strokeWidth={1.8}
        />
      ) : (
        <Users
          size={size * 0.5}
          color={subdued ? "#ff9b89" : "white"}
          strokeWidth={1.8}
        />
      )}
    </View>
  );
}
export function Find({
  query,
  change,
  hint,
  dark = false,
}: {
  dark?: boolean;
  query: string;
  change: (v: string) => void;
  hint: string;
}) {
  return (
    <View style={[s.row, s.search, dark && d.search]}>
      <Search size={17} color={dark ? "#989ba3" : muted} />
      <TextInput
        accessibilityLabel={hint}
        style={{
          flex: 1,
          minWidth: 0,
          color: dark ? "#f5f5f7" : navy,
          fontSize: 16,
          paddingVertical: 0,
          minHeight: 44,
        }}
        value={query}
        onChangeText={change}
        placeholder={hint}
        placeholderTextColor={dark ? "#989ba3" : muted}
        returnKeyType="search"
      />
      {!!query && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={10}
          onPress={() => change("")}
        >
          <X size={18} color={dark ? "#c3c5cc" : navy} />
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
    <View style={[s.inbox, chat && d.inbox]}>
      <View style={[s.toolbar, chat && d.toolbar]}>
        <View style={[s.row, { gap: 10 }]}>
          <View style={{ flex: 1 }}>
            <Find
              query={query}
              change={(v) => {
                reset();
                search(v);
              }}
              hint={hint}
              dark={chat}
            />
          </View>
          {chat && assistant && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kirei Assistant"
              onPress={assistant}
              style={({ pressed }) => [
                s.center,
                s.assistant,
                chat && d.assistant,
                pressed && { opacity: 0.55 },
              ]}
            >
              <Image
                source={require("./mark.png")}
                style={{ width: 25, height: 25, tintColor: "#e3edff" }}
              />
            </Pressable>
          )}
        </View>
        <ScrollView
          style={{ flexGrow: 0 }}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: chat ? 0 : 1,
            gap: chat ? 8 : 5,
            alignItems: "center",
          }}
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
              style={[s.center, { flexGrow: chat ? 0 : 1, minHeight: 44 }]}
            >
              <View
                style={[
                  s.filter,
                  {
                    backgroundColor: chat
                      ? f === filter
                        ? "#263446"
                        : "#202023"
                      : f === filter
                        ? "#246bd8"
                        : "#dce6f3",
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 13,
                    letterSpacing: -0.16,
                    fontWeight: "600",
                    color: chat
                      ? f === filter
                        ? "#bcd5ff"
                        : "#b0b1b8"
                      : f === filter
                        ? "#fff"
                        : "#575d68",
                  }}
                >
                  {f}
                </Text>
              </View>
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
        contentContainerStyle={{ paddingBottom: chat ? 90 : 24 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={{ padding: 20, gap: 8 }}>
            <Text style={[s.title, chat && d.title]}>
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
            <Text style={[s.meta, chat && d.meta]}>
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
            [ink] = tones[i.kind];
          const when = job?.scheduled_date;
          const schedule = when
            ? stamp(when.length === 10 ? when + "T12:00:00" : when).replace(
                / \d{4}$/,
                "",
              )
            : "";
          const participants =
            i.staff?.kind === "group"
              ? i.staff.participants.map((person) => person.name).join(", ")
              : "";
          const context = job
            ? i.subtitle
            : i.kind === "Group"
              ? i.subtitle
              : "";
          return (
            <Swipe
              right={
                !chat || privateNotes || busy
                  ? undefined
                  : {
                      label: unread ? "Read" : "Unread",
                      icon: unread ? "read" : "unread",
                      action: () =>
                        save(i.id, {
                          unread: !unread,
                          seen: i.activity || new Date().toISOString(),
                        }),
                    }
              }
              left={
                privateNotes || busy
                  ? undefined
                  : { label: "More", icon: "more", action: () => choose(i.id) }
              }
            >
              <View
                style={[
                  s.tile,
                  chat && d.inbox,
                  p?.color
                    ? { backgroundColor: chat ? darkTint(p.color) : p.color }
                    : null,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  onLongPress={() => choose(i.id)}
                  onPress={() => onOpen(i, chat ? "Chat" : "Overview")}
                  style={({ pressed }) => [
                    s.cardBody,
                    chat && d.cardBody,
                    pressed && {
                      backgroundColor: chat ? "#202024" : "#f3f5f9",
                    },
                  ]}
                >
                  <View style={{ marginTop: 2 }}>
                    <Avatar item={i} size={chat ? 52 : 62} subdued={chat} />
                    {unread && !chat && (
                      <View accessibilityLabel="Unread" style={s.dot} />
                    )}
                  </View>
                  <View style={[s.cardHeading, chat && d.cardHeading]}>
                    <View style={s.row}>
                      <Text
                        numberOfLines={chat ? 1 : 2}
                        style={[s.cardTitle, chat && d.cardTitle]}
                      >
                        {i.title}
                      </Text>
                      {p?.favourite && (
                        <Star
                          size={14}
                          color="#ad6600"
                          fill="#ffbd12"
                          accessibilityLabel="Favourite"
                        />
                      )}
                      {p?.pinned && (
                        <Pin
                          color={chat ? "#9c9fa8" : muted}
                          size={13}
                          accessibilityLabel="Pinned"
                        />
                      )}
                      {!!i.activity && (
                        <Text
                          style={[
                            s.time,
                            chat && d.time,
                            unread && {
                              color: chat ? "#72a7ff" : blue,
                              fontWeight: "700",
                            },
                          ]}
                        >
                          {stamp(i.activity, true)}
                        </Text>
                      )}
                    </View>
                    {chat && (
                      <Text
                        numberOfLines={2}
                        style={[
                          s.preview,
                          chat && d.preview,
                          !privateNotes && { paddingRight: 28 },
                          unread && {
                            color: chat ? "#d9dbe1" : navy,
                            fontWeight: "600",
                          },
                        ]}
                      >
                        {i.snippet ||
                          (privateNotes
                            ? "No private notes"
                            : job
                              ? "No job updates yet"
                              : "No messages yet")}
                      </Text>
                    )}
                    {chat ? (
                      job && (
                        <Text
                          numberOfLines={1}
                          style={[d.meta, { paddingRight: 28 }]}
                        >
                          {[job.number, status(job), schedule]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      )
                    ) : (
                      <>
                        <View
                          style={[s.row, { paddingRight: 31, marginTop: 3 }]}
                        >
                          <View style={[s.tag, { backgroundColor: ink }]}>
                            <Text style={[s.kind, { color: "white" }]}>
                              {i.kind}
                            </Text>
                          </View>
                          {!!context && (
                            <Text
                              style={[s.meta, { flex: 1 }]}
                              numberOfLines={1}
                            >
                              {context}
                            </Text>
                          )}
                          {!context && !!i.created && (
                            <Text style={s.meta} numberOfLines={1}>
                              Since {stamp(i.created)}
                            </Text>
                          )}
                        </View>
                        {!!job?.property_address && (
                          <View style={s.row}>
                            <MapPin size={13} color={muted} />
                            <Text
                              numberOfLines={1}
                              style={[s.meta, { flex: 1 }]}
                            >
                              {job.property_address}
                            </Text>
                          </View>
                        )}
                        {!!participants && (
                          <Text numberOfLines={1} style={s.meta}>
                            {participants}
                          </Text>
                        )}
                        {!!context && (!!i.created || !!when) && (
                          <View style={s.row}>
                            {!!when && <CalendarDays size={13} color={ink} />}
                            <Text numberOfLines={1} style={s.meta}>
                              {[
                                schedule,
                                i.created ? "Created " + stamp(i.created) : "",
                              ]
                                .filter(Boolean)
                                .join("  ·  ")}
                            </Text>
                          </View>
                        )}
                      </>
                    )}
                  </View>
                </Pressable>
                {!privateNotes && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={"Options for " + i.title}
                    onPress={() => choose(i.id)}
                    style={[s.center, s.options, chat && d.options]}
                  >
                    {unread && chat ? (
                      <View accessibilityLabel="Unread" style={d.unread} />
                    ) : (
                      <Ellipsis
                        size={chat ? 16 : 19}
                        color={chat ? "#85858b" : "#828995"}
                      />
                    )}
                  </Pressable>
                )}
              </View>
            </Swipe>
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
                  {!!current.job?.property_address && (
                    <Text style={s.meta}>{current.job.property_address}</Text>
                  )}
                  {current.staff?.kind === "group" && (
                    <Text style={s.meta}>
                      {current.staff.participants.map((p) => p.name).join(", ")}
                    </Text>
                  )}
                  {!!current.created && (
                    <Text style={s.meta}>Created {stamp(current.created)}</Text>
                  )}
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
              {chat && (
                <>
                  {action(
                    <Star color={blue} size={20} />,
                    pref.favourite
                      ? "Remove from favourites"
                      : "Add to favourites",
                    () => save(chosen, { favourite: !pref.favourite }),
                  )}
                  {action(
                    <Archive color={blue} size={20} />,
                    pref.archived ? "Unarchive chat" : "Archive chat",
                    () => save(chosen, { archived: !pref.archived }),
                  )}
                </>
              )}
              <Text style={[s.meta, { marginVertical: 9 }]}>
                Chat preferences · This session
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
                      backgroundColor: "white",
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
  inbox: { flex: 1, backgroundColor: "#E8EFF8" },
  toolbar: { gap: 5, paddingTop: 8, paddingHorizontal: 17, paddingBottom: 2 },
  assistant: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#eff3fa",
  },
  filter: {
    width: "100%",
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
  },
  cardBody: {
    flexDirection: "row",
    gap: 13,
    paddingLeft: 17,
    paddingRight: 18,
    alignItems: "flex-start",
    paddingTop: 16,
  },
  cardHeading: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#e4e6eb",
    paddingBottom: 16,
  },
  cardTitle: {
    flex: 1,
    fontSize: 18,
    lineHeight: 23,
    letterSpacing: -0.45,
    fontWeight: "700",
    color: "#111318",
  },
  time: {
    fontSize: 12,
    lineHeight: 17,
    color: "#686d76",
    fontVariant: ["tabular-nums"],
  },
  preview: {
    fontSize: 15,
    letterSpacing: -0.16,
    lineHeight: 20,
    color: "#545964",
  },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  kind: { fontSize: 11, lineHeight: 16, fontWeight: "600" },
  options: { position: "absolute", right: 6, top: 41, width: 44, height: 44 },
  defaultColour: { minHeight: 48, paddingVertical: 9, gap: 9, marginTop: 10 },
  defaultSwatch: { width: 24, height: 24, borderRadius: 7, borderWidth: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  center: { alignItems: "center", justifyContent: "center" },
  search: {
    backgroundColor: "#dce6f3",
    paddingHorizontal: 14,
    borderRadius: 22,
    gap: 8,
  },
  title: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    letterSpacing: -0.35,
    color: navy,
  },
  meta: { fontSize: 12, lineHeight: 17, color: "#686d76", flexShrink: 1 },
  tile: { backgroundColor: "#f1f5fb" },
  dot: {
    position: "absolute",
    top: 1,
    right: 0,
    backgroundColor: "#ed3218",
    width: 15,
    height: 15,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: "white",
  },
});

// Custom colours remain identifiable as quiet tinted surfaces on the dark Chats tab.
function darkTint(color: string) {
  const index = tints.indexOf(color);
  return (
    ["#171719", "#111e31", "#2b1b19", "#122721", "#221b31"][index] || "#171719"
  );
}
const d = StyleSheet.create({
  inbox: { backgroundColor: "#0b0b0c" },
  toolbar: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 4, gap: 4 },
  search: { backgroundColor: "#202023", borderRadius: 15 },
  assistant: { backgroundColor: "#202023" },
  title: { color: "#f4f4f6" },
  cardBody: { paddingLeft: 16, paddingRight: 16, paddingTop: 14, gap: 12 },
  cardHeading: {
    gap: 3,
    borderColor: "#29292d",
    paddingBottom: 13,
    minHeight: 66,
  },
  cardTitle: {
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: -0.25,
    color: "#f3f3f5",
    fontWeight: "700",
  },
  preview: {
    fontSize: 15,
    lineHeight: 20,
    color: "#a1a1aa",
    letterSpacing: -0.1,
  },
  time: { fontSize: 13, lineHeight: 18, color: "#9c9ca5", flexShrink: 0 },
  meta: { color: "#92929c", fontSize: 11, lineHeight: 16 },
  unread: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#438fff",
  },
  options: { top: 31, right: 5 },
});
