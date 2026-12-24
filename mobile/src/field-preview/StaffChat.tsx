import { Avatar, PersonAvatar, teamItem } from "./Inbox";
import ChatOpening from "./ChatOpening";
import GlassHeader from "./GlassHeader";
import type { ThreadConfig } from "../../field-preview/messaging";
import { PrivateSheet, useExitGuard, type ExitGuard } from "./ScreenSafety";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  MessageSquare,
  Plus,
  RefreshCw,
  Reply,
  Send,
  X,
} from "lucide-react-native";
import type {
  StaffAPI,
  StaffMessage,
  StaffPerson,
  StaffThread,
} from "../../field-preview/staff";

type Props = {
  messaging?: ThreadConfig;
  exitGuard?: ExitGuard;
  api: StaffAPI;
  onClose: () => void;
  initialId?: string;
  inboxThread?: StaffThread;
  composing?: boolean;
};
type Draft = { text: string; reply: string | null; key: string | null };
const blank = (): Draft => ({ text: "", reply: null, key: null });
const C = {
  navy: "#12233F",
  blue: "#3382ff",
  red: "#ff4329",
  light: "#E8EFF8",
  line: "#dce5f0",
  muted: "#536780",
};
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
export default function StaffChat(props: Props) {
  return (
    <Chat
      key={JSON.stringify([props.api.userId, props.initialId])}
      {...props}
    />
  );
}
function Chat({
  messaging,
  api,
  onClose,
  initialId,
  inboxThread,
  exitGuard,
  composing = false,
}: Props) {
  const [directory, setDirectory] = useState<{
      threads: StaffThread[];
      people: StaffPerson[];
    } | null>(null),
    [messages, setMessages] = useState<StaffMessage[]>([]);
  const [selected, setSelected] = useState<string | null>(initialId ?? null),
    [creating, setCreating] = useState(composing),
    [query, setQuery] = useState("");
  const [kind, setKind] = useState<"direct" | "group">("direct"),
    [title, setTitle] = useState(""),
    [people, setPeople] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}),
    [loading, setLoading] = useState(true),
    [stale, setStale] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [managing, setManaging] = useState(false),
    [revokeId, setRevokeId] = useState<string | null>(null);
  const alive = useRef(true),
    serial = useRef(0),
    lock = useRef(false),
    selectedRef = useRef<string | null>(initialId ?? null),
    follow = useRef(true),
    log = useRef<ScrollView>(null),
    input = useRef<TextInput>(null);
  const startKey = useRef<{ signature: string; key: string } | null>(null);
  const thread = directory?.threads.find((t) => t.id === selected),
    draft = selected ? drafts[selected] || blank() : blank();
  const disabled = loading || stale || !!busy;
  const [rich, setRich] = useState({ dirty: false, saving: false });
  const draftChange = React.useCallback(
    (dirty: boolean, saving: boolean) =>
      setRich((old) =>
        old.dirty === dirty && old.saving === saving ? old : { dirty, saving },
      ),
    [],
  );
  useExitGuard(
    exitGuard,
    !!(
      rich.dirty ||
      Object.values(drafts).some((d) => d.text || d.reply) ||
      (creating && (title || people.length))
    ),
    !!busy || rich.saving,
  );
  const [orderSource, setOrderSource] = useState("");
  const [jobQuery, filterJobs] = useState("");
  function wipe() {
    setOrderSource("");
    setDirectory(null);
    setMessages([]);
    setDrafts({});
    setPeople([]);
    setTitle("");
    setQuery("");
    setSelected(null);
    selectedRef.current = null;
    setManaging(false);
    setDetailsOpen(false);
    setRevokeId(null);
    startKey.current = null;
  }
  function fail(e: unknown) {
    if (selectedRef.current)
      messaging?.recent?.forget({ kind: "staff", id: selectedRef.current });
    const code = e instanceof Error ? e.message : "";
    if (code === "ACCESS" || code === "UNAVAILABLE") {
      serial.current++;
      setLoading(false);
      if (code === "ACCESS" && selectedRef.current)
        messaging?.purge?.({ kind: "staff", id: selectedRef.current });
      wipe();
      setError(
        code === "UNAVAILABLE"
          ? "Staff messaging is not available on this server yet. No conversation has been created."
          : "Conversation access is unavailable. Messages and drafts have been cleared.",
      );
    } else
      setError(
        "Could not refresh staff messaging. Drafts are kept here. Retry to check access before sending.",
      );
    setStale(true);
  }
  async function refresh(
    id: string | null = selectedRef.current,
    force = false,
    silent = false,
    transcriptOnly = false,
  ) {
    if (lock.current && !force) return;
    const version = ++serial.current;
    if (!silent) setLoading(true);
    try {
      if (transcriptOnly && id && thread?.id === id && !stale && !loading) {
        const rows = await api.messages(id);
        if (
          !alive.current ||
          version !== serial.current ||
          selectedRef.current !== id ||
          AppState.currentState !== "active"
        )
          return;
        messaging?.recent?.confirm(
          { kind: "staff", id },
          rows.slice(-10).map((m) => ({ id: m.id, text: m.body })),
        );
        setMessages(rows);
        setError("");
        return;
      }
      const [next, rows] =
        id && api.open
          ? await api.open(id)
          : await Promise.all([api.list(), id ? api.messages(id) : []]);
      if (!alive.current || version !== serial.current) return;
      messaging?.recent?.retain(
        "staff",
        next.threads.map((t) => t.id),
      );
      if (id && !next.threads.some((t) => t.id === id)) {
        messaging?.purge?.({ kind: "staff", id });
        setDirectory(next);
        setMessages([]);
        setDrafts((old) => {
          const copy = { ...old };
          delete copy[id];
          return copy;
        });
        setSelected(null);
        selectedRef.current = null;
        setOrderSource("");
        setManaging(false);
        setDetailsOpen(false);
        setRevokeId(null);
        setError(
          "This conversation is no longer available. Its draft has been cleared.",
        );
        setStale(false);
        return;
      }
      setDirectory(next);
      if (silent && id && AppState.currentState === "active")
        messaging?.recent?.confirm(
          { kind: "staff", id },
          rows.slice(-10).map((m) => ({ id: m.id, text: m.body })),
        );
      setMessages(rows);
      setStale(false);
      setError("");
    } catch (e) {
      if (alive.current && version === serial.current) fail(e);
    } finally {
      if (alive.current && version === serial.current) setLoading(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active")
        void refresh(selectedRef.current, false, true);
    }, 30000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive.current = false;
      serial.current++;
      clearInterval(timer);
      sub.remove();
    };
  }, [api]);
  useEffect(() => {
    if (composing) setCreating(true);
  }, [composing]);
  function open(id: string) {
    serial.current++;
    selectedRef.current = id;
    setSelected(id);
    setCreating(false);
    setMessages([]);
    setManaging(false);
    setDetailsOpen(false);
    setRevokeId(null);
    setQuery("");
    follow.current = true;
    void refresh(id);
  }
  function back() {
    if (lock.current) return;
    if (initialId || composing || (messaging && selected)) return onClose();
    serial.current++;
    setSelected(null);
    selectedRef.current = null;
    setMessages([]);
    setCreating(false);
    setManaging(false);
    setDetailsOpen(false);
    setRevokeId(null);
    setQuery("");
    void refresh(null);
  }
  function edit(change: Partial<Draft>) {
    if (!selected) return;
    setDrafts((old) => ({
      ...old,
      [selected]: { ...(old[selected] || blank()), ...change, key: null },
    }));
  }
  async function mutate(
    label: string,
    action: () => Promise<void>,
    success: () => void,
  ) {
    if (lock.current || disabled) return;
    lock.current = true;
    setBusy(label);
    setError("");
    serial.current++;
    try {
      await action();
      if (alive.current) {
        success();
        await refresh(selectedRef.current, true);
      }
    } catch (e) {
      if (alive.current) {
        if (e instanceof Error && ["ACCESS", "UNAVAILABLE"].includes(e.message))
          fail(e);
        else
          setError(
            "The change could not be confirmed. Your draft is kept. Retry the same details safely, or refresh to check the conversation.",
          );
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy("");
    }
  }
  function send() {
    if (!selected || !api.canWrite || !draft.text.trim()) return;
    const id = selected,
      key = draft.key || api.requestId();
    setDrafts((old) => ({ ...old, [id]: { ...(old[id] || blank()), key } }));
    void mutate(
      "Sending",
      () => api.send(id, draft.text.trim(), key, draft.reply),
      () => {
        setDrafts((old) => ({ ...old, [id]: blank() }));
        follow.current = true;
      },
    );
  }
  const candidates = directory?.people.filter((p) => p.id !== api.userId) || [];
  const validPeople =
    people.length > 0 &&
    people.every((id) => candidates.some((p) => p.id === id)) &&
    (kind === "group" || people.length === 1);
  function create() {
    if (!api.canWrite || !validPeople || (kind === "group" && !title.trim()))
      return;
    const signature = JSON.stringify([
      kind,
      [...people].sort(),
      kind === "group" ? title.trim() : null,
    ]);
    if (startKey.current?.signature !== signature)
      startKey.current = { signature, key: api.requestId() };
    const key = startKey.current.key;
    let created = "";
    void mutate(
      "Creating",
      async () => {
        created = await api.start(
          kind,
          people,
          kind === "group" ? title.trim() : null,
          key,
        );
      },
      () => {
        setCreating(false);
        setPeople([]);
        setTitle("");
        startKey.current = null;
        selectedRef.current = created;
        setSelected(created);
        setMessages([]);
        follow.current = true;
      },
    );
  }
  const personFor = (id: string, fallback?: StaffPerson): StaffPerson =>
    directory?.people.find((p) => p.id === id) ||
    thread?.participants.find((p) => p.id === id) ||
    fallback || {
      id,
      name: "Former participant",
    };
  const personName = (id: string) => personFor(id).name;
  // Header identity only. Never reuse directory permissions or a previous chat.
  const headerThread =
    thread ||
    (loading && !directory && selected && inboxThread?.id === selected
      ? inboxThread
      : undefined);
  const directPerson =
    thread?.kind === "direct"
      ? thread.participants.find((p) => p.id !== api.userId)
      : undefined;
  const rows =
    directory?.threads.filter((t) =>
      [t.title, ...t.participants.map((p) => p.name)].some((value) =>
        value.toLowerCase().includes(query.toLowerCase().trim()),
      ),
    ) || [];
  return (
    <View style={s.root}>
      {orderSource && thread && messaging?.orderForJob && !stale ? (
        <PrivateSheet
          visible
          animationType="slide"
          onRequestClose={() => setOrderSource("")}
        >
          <View
            style={{
              flex: 1,
              paddingHorizontal: 18,
              paddingTop: 54,
              gap: 12,
              backgroundColor: "#f4f7fb",
            }}
          >
            <Button label="Cancel" onPress={() => setOrderSource("")} />
            <Text style={{ fontSize: 22, fontWeight: "700", color: "#14233c" }}>
              Choose a job
            </Text>
            <Text style={{ color: "#435775", lineHeight: 20 }}>
              Only you see this draft. The message stays in this chat.
            </Text>
            <TextInput
              value={jobQuery}
              onChangeText={filterJobs}
              placeholder="Find a job"
              accessibilityLabel="Find a job for this order"
              style={{
                backgroundColor: "#fff",
                color: "#162339",
                fontSize: 16,
                padding: 14,
                borderRadius: 16,
              }}
            />
            <ScrollView keyboardShouldPersistTaps="handled">
              {messaging.destinations
                .filter(
                  (t) =>
                    t.kind === "job" &&
                    (t.label + " " + t.hint)
                      .toLowerCase()
                      .includes(jobQuery.toLowerCase().trim()),
                )
                .map((t) => (
                  <Pressable
                    key={t.id}
                    accessibilityRole="button"
                    accessibilityLabel={"Prepare order for " + t.label}
                    disabled={disabled}
                    style={{
                      padding: 16,
                      marginBottom: 6,
                      backgroundColor: "#fff",
                      borderRadius: 14,
                    }}
                    onPress={() => {
                      setOrderSource("");
                      messaging.orderForJob?.(t.id, orderSource);
                    }}
                  >
                    <Text
                      style={{
                        color: "#15253a",
                        fontSize: 16,
                        fontWeight: "600",
                      }}
                    >
                      {t.label}
                    </Text>
                    <Text style={{ color: "#526681", marginTop: 4 }}>
                      {t.hint}
                    </Text>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        </PrivateSheet>
      ) : null}
      {selected && !creating ? (
        <GlassHeader
          title={headerThread?.title || "Conversation"}
          audience="Participants only"
          avatar={
            headerThread ? (
              directPerson ? (
                <PersonAvatar person={personFor(directPerson.id)} size={34} />
              ) : (
                <Avatar item={teamItem(headerThread)} size={34} />
              )
            ) : undefined
          }
          backLabel="Back to chats"
          onBack={back}
          backDisabled={!!busy}
          titleLabel={
            thread?.kind === "group" &&
            thread.created_by === api.userId &&
            api.canWrite
              ? detailsOpen
                ? "Hide participants"
                : "Manage participants"
              : "Conversation details"
          }
          expanded={detailsOpen}
          titleDisabled={!thread || !!busy}
          onTitle={() => {
            setDetailsOpen(!detailsOpen);
            setManaging(
              !detailsOpen &&
                thread?.kind === "group" &&
                thread.created_by === api.userId &&
                api.canWrite,
            );
          }}
          refreshLabel="Refresh staff conversations"
          onRefresh={() => void refresh()}
          loading={loading || !!busy}
          toolsEnabled={!detailsOpen}
        />
      ) : (
        <View style={s.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              selected || creating
                ? "Back to chats"
                : "Close staff conversations"
            }
            disabled={!!busy}
            onPress={selected || creating ? back : onClose}
            style={s.icon}
          >
            <ArrowLeft color="#ffffff" size={23} />
          </Pressable>
          {thread &&
            (directPerson ? (
              <PersonAvatar person={personFor(directPerson.id)} size={36} />
            ) : (
              <Avatar item={teamItem(thread)} size={36} />
            ))}
          <Pressable
            style={s.headerCopy}
            accessibilityRole="button"
            accessibilityLabel={
              thread?.kind === "group" &&
              thread.created_by === api.userId &&
              api.canWrite
                ? detailsOpen
                  ? "Hide participants"
                  : "Manage participants"
                : "Conversation details"
            }
            accessibilityState={{ expanded: detailsOpen }}
            disabled={!thread || !!busy}
            onPress={() => {
              setDetailsOpen(!detailsOpen);
              setManaging(
                !detailsOpen &&
                  thread?.kind === "group" &&
                  thread.created_by === api.userId &&
                  api.canWrite,
              );
            }}
          >
            <Text style={s.heading} numberOfLines={1}>
              {creating
                ? "New conversation"
                : thread?.title || "Staff conversations"}
            </Text>
            <Text
              numberOfLines={1}
              style={[s.hint, { color: "#bacbe2", fontSize: 11 }]}
            >
              {thread
                ? `${thread.participants.length} participants · ${thread.kind === "group" ? "Group" : "Direct"}`
                : "Participant-only staff messaging"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh staff conversations"
            disabled={loading || !!busy}
            onPress={() => void refresh()}
            style={s.icon}
          >
            {loading ? (
              <ActivityIndicator color="#b9d4ff" />
            ) : (
              <RefreshCw size={19} color="#b9d4ff" />
            )}
          </Pressable>
          {!selected && !creating && api.canWrite && !!directory && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New staff conversation"
              disabled={disabled}
              onPress={() => {
                setCreating(true);
                setQuery("");
              }}
              style={s.plus}
            >
              <Plus size={23} color="#fff" />
            </Pressable>
          )}
        </View>
      )}
      {!!error && (
        <View style={s.errorBox}>
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
          <Button
            label="Retry refresh"
            disabled={loading || !!busy}
            onPress={() => void refresh()}
          />
        </View>
      )}
      {!directory && selected && loading && !creating ? (
        <ChatOpening
          recent={messaging?.recent}
          target={{ kind: "staff", id: selected }}
        />
      ) : !directory ? (
        <View style={s.empty}>
          {loading ? (
            <ActivityIndicator color={C.blue} />
          ) : (
            <MessageSquare size={32} color={C.muted} />
          )}
          <Text style={s.hint}>
            {loading
              ? "Checking messaging availability…"
              : "Staff messaging cannot be opened."}
          </Text>
        </View>
      ) : creating ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.content}
        >
          {!api.canWrite ? (
            <Text style={s.hint}>Your role cannot create conversations.</Text>
          ) : (
            <>
              <Text style={s.intro}>
                Choose who can read this conversation. Messages are available to
                its participants, not the company job feed.
              </Text>
              <View style={s.actions}>
                {(["direct", "group"] as const).map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityLabel={
                      value === "direct"
                        ? "Direct conversation"
                        : "Group conversation"
                    }
                    accessibilityState={{
                      selected: kind === value,
                      disabled: !!busy,
                    }}
                    disabled={!!busy}
                    onPress={() => {
                      setKind(value);
                      setPeople([]);
                      startKey.current = null;
                    }}
                    style={[s.choice, kind === value && s.chosen]}
                  >
                    <Text style={s.buttonText}>
                      {value === "direct" ? "Direct" : "Group"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {kind === "group" && (
                <>
                  <Text style={s.label}>Group name</Text>
                  <TextInput
                    accessibilityLabel="Group name"
                    placeholder="Name this group"
                    placeholderTextColor={C.muted}
                    maxLength={120}
                    value={title}
                    editable={!busy}
                    onChangeText={(value) => {
                      setTitle(value);
                      startKey.current = null;
                    }}
                    style={s.input}
                  />
                </>
              )}
              <Text style={s.label}>
                {kind === "direct"
                  ? "Choose one person"
                  : "Choose participants"}
              </Text>
              <TextInput
                accessibilityLabel="Search staff"
                placeholder="Search names"
                placeholderTextColor={C.muted}
                value={query}
                onChangeText={setQuery}
                style={s.input}
              />
              {candidates
                .filter((p) =>
                  p.name.toLowerCase().includes(query.toLowerCase().trim()),
                )
                .map((person) => (
                  <Pressable
                    key={person.id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={person.name}
                    accessibilityState={{
                      checked: people.includes(person.id),
                      disabled: !!busy,
                    }}
                    disabled={!!busy}
                    onPress={() => {
                      setPeople((old) =>
                        kind === "direct"
                          ? [person.id]
                          : old.includes(person.id)
                            ? old.filter((id) => id !== person.id)
                            : old.length < 99
                              ? [...old, person.id]
                              : old,
                      );
                      startKey.current = null;
                    }}
                    style={s.person}
                  >
                    <PersonAvatar person={person} size={44} />
                    <Text style={s.personName}>{person.name}</Text>
                    <View
                      style={[s.check, people.includes(person.id) && s.checkOn]}
                    >
                      {people.includes(person.id) && (
                        <Check size={16} color="#fff" />
                      )}
                    </View>
                  </Pressable>
                ))}
              {!candidates.length && (
                <Text style={s.hint}>No other active staff are available.</Text>
              )}
              <Text style={s.hint}>
                {people.length} selected · You are included automatically
              </Text>
              <Button
                label={busy === "Creating" ? "Starting…" : "Start chat"}
                primary
                disabled={
                  disabled ||
                  !validPeople ||
                  (kind === "group" && !title.trim())
                }
                onPress={create}
              />
            </>
          )}
        </ScrollView>
      ) : selected ? (
        <>
          {thread && detailsOpen && (
            <View style={s.threadInfo}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={s.members}
              >
                {thread.participants.map((person) => (
                  <View key={person.id} style={s.memberChip}>
                    <PersonAvatar person={personFor(person.id)} size={26} />
                    <Text style={s.memberName}>{person.name}</Text>
                  </View>
                ))}
              </ScrollView>
            </View>
          )}
          {managing && thread && (
            <ScrollView
              style={{ maxHeight: 210 }}
              contentContainerStyle={s.manage}
            >
              <Text style={s.manageLabel}>Manage access</Text>
              {thread.participants
                .filter((p) => p.id !== api.userId)
                .map((person) => (
                  <View key={person.id} style={s.manageRow}>
                    <View style={s.memberIdentity}>
                      <PersonAvatar person={personFor(person.id)} size={42} />
                      <Text style={s.personName}>{person.name}</Text>
                      {revokeId !== person.id && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${person.name}`}
                          disabled={disabled}
                          onPress={() => setRevokeId(person.id)}
                          style={({ pressed }) => [
                            s.remove,
                            (pressed || disabled) && { opacity: 0.5 },
                          ]}
                        >
                          <Text style={s.removeLabel}>Remove</Text>
                        </Pressable>
                      )}
                    </View>
                    {revokeId === person.id && (
                      <View style={s.confirm}>
                        <Text style={s.hint}>
                          Remove access for {person.name}? They will no longer
                          read or send messages here.
                        </Text>
                        <View style={s.actions}>
                          <Button
                            label="Cancel removal"
                            disabled={!!busy}
                            onPress={() => setRevokeId(null)}
                          />
                          <Button
                            label="Confirm remove participant"
                            disabled={disabled}
                            onPress={() =>
                              void mutate(
                                "Removing",
                                () => api.revoke(thread.id, person.id),
                                () => setRevokeId(null),
                              )
                            }
                          />
                        </View>
                      </View>
                    )}
                  </View>
                ))}
            </ScrollView>
          )}
          {messaging && thread && directory ? (
            <messaging.Thread
              key={thread.id}
              context={{
                ...messaging,
                destinations: [
                  ...messaging.destinations.filter((d) => d.kind !== "staff"),
                  ...directory.threads.map((t) => ({
                    kind: "staff" as const,
                    id: t.id,
                    label: t.title,
                    hint:
                      t.kind === "direct"
                        ? "Direct · Participants only"
                        : "Group · " + t.participants.length + " members",
                  })),
                ],
                choices: [
                  ...messaging.choices.filter((c) => c.kind === "job"),
                  ...directory.people.map((p) => ({
                    id: p.id,
                    kind: "person" as const,
                    label: p.name,
                    hint: "Team member",
                  })),
                  ...directory.threads.map((t) => ({
                    kind: "staff" as const,
                    id: t.id,
                    label: t.title,
                    hint:
                      t.kind === "direct"
                        ? "Direct conversation"
                        : "Team group",
                  })),
                ],
              }}
              target={{ kind: "staff", id: thread.id }}
              onDraft={draftChange}
              messages={messages.map((m) => ({
                id: m.id,
                content: m.body,
                created_at: m.created_at,
                mine: m.sender_id === api.userId,
                authorId: m.sender_id,
                author: personName(m.sender_id),
                portrait: thread.participants.find(
                  (person) => person.id === m.sender_id,
                )?.portrait,
                reply_id: m.reply_to_id,
              }))}
              writable={api.canWrite}
              disabled={disabled || detailsOpen || !!orderSource}
              prepareOrder={
                messaging.orderForJob &&
                messaging.destinations.some((t) => t.kind === "job")
                  ? (text) => {
                      filterJobs("");
                      setOrderSource(text);
                    }
                  : undefined
              }
              loading={loading}
              stale={stale}
              refresh={() => refresh(selectedRef.current, false, true, true)}
              extra={[]}
              revocation={() => fail(Error("ACCESS"))}
            />
          ) : (
            <>
              <ScrollView
                ref={log}
                style={s.flex}
                contentContainerStyle={s.messages}
                keyboardShouldPersistTaps="handled"
                refreshControl={
                  <RefreshControl
                    refreshing={loading}
                    onRefresh={() => void refresh()}
                  />
                }
                onContentSizeChange={() => {
                  if (follow.current)
                    log.current?.scrollToEnd({ animated: false });
                }}
                onScroll={(event) => {
                  const { layoutMeasurement, contentOffset, contentSize } =
                    event.nativeEvent;
                  follow.current =
                    layoutMeasurement.height + contentOffset.y >=
                    contentSize.height - 70;
                }}
                scrollEventThrottle={100}
              >
                <Text style={s.latest}>
                  Latest {messages.length} messages · Refreshes while open
                </Text>
                {!messages.length && !loading && (
                  <Text style={s.hint}>No messages yet.</Text>
                )}
                {messages.map((message) => {
                  const replied = messages.find(
                    (m) => m.id === message.reply_to_id,
                  );
                  return (
                    <View
                      key={message.id}
                      style={[
                        s.bubble,
                        message.sender_id === api.userId && s.own,
                      ]}
                    >
                      <View style={s.memberIdentity}>
                        <PersonAvatar
                          person={personFor(message.sender_id)}
                          size={26}
                        />
                        <Text style={s.author}>
                          {personName(message.sender_id)}
                        </Text>
                      </View>
                      {message.reply_to_id && (
                        <View style={s.quote}>
                          <Text style={s.quoteText} numberOfLines={3}>
                            {replied
                              ? `${personName(replied.sender_id)}: ${replied.body}`
                              : "Reply to an earlier message"}
                          </Text>
                        </View>
                      )}
                      <Text selectable style={s.body}>
                        {message.body}
                      </Text>
                      <Text style={s.time}>
                        {new Date(message.created_at).toLocaleString()}
                      </Text>
                      {api.canWrite && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Reply to ${personName(message.sender_id)} at ${new Date(message.created_at).toLocaleString()}`}
                          disabled={disabled}
                          onPress={() => {
                            edit({ reply: message.id });
                            input.current?.focus();
                          }}
                          style={s.reply}
                        >
                          <Reply size={15} color={C.blue} />
                          <Text style={s.buttonText}>Reply</Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
              {api.canWrite ? (
                <View style={s.composer}>
                  {draft.reply && (
                    <View style={s.replyPreview}>
                      <Text numberOfLines={2} style={s.quoteText}>
                        {messages.find((m) => m.id === draft.reply)?.body ||
                          "Reply to an earlier message"}
                      </Text>
                      <Pressable
                        accessibilityLabel="Cancel reply"
                        accessibilityRole="button"
                        disabled={!!busy}
                        onPress={() => edit({ reply: null })}
                        style={s.icon}
                      >
                        <X size={18} color={C.muted} />
                      </Pressable>
                    </View>
                  )}
                  <View style={s.composeRow}>
                    <TextInput
                      ref={input}
                      accessibilityLabel="Staff message"
                      placeholder="Message participants…"
                      placeholderTextColor={C.muted}
                      multiline
                      maxLength={10000}
                      editable={!busy}
                      value={draft.text}
                      onChangeText={(value) => edit({ text: value })}
                      style={[s.input, s.messageInput]}
                    />
                    <Pressable
                      accessibilityLabel={
                        busy === "Sending"
                          ? "Sending staff message"
                          : "Send staff message"
                      }
                      accessibilityRole="button"
                      disabled={disabled || !draft.text.trim()}
                      accessibilityState={{
                        disabled: disabled || !draft.text.trim(),
                      }}
                      onPress={send}
                      style={[
                        s.send,
                        (disabled || !draft.text.trim()) && s.disabled,
                      ]}
                    >
                      {busy === "Sending" ? (
                        <ActivityIndicator color="#fff" />
                      ) : (
                        <Send size={20} color="#fff" />
                      )}
                    </Pressable>
                  </View>
                  <Text style={s.hint}>
                    {draft.text.length}/10000 · Participants only
                  </Text>
                </View>
              ) : (
                <Text style={s.readOnly}>
                  Your role has read-only access to this conversation.
                </Text>
              )}
            </>
          )}
        </>
      ) : (
        <ScrollView
          contentContainerStyle={s.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => void refresh()}
            />
          }
        >
          <TextInput
            accessibilityLabel="Search staff conversations"
            placeholder="Search conversations or people"
            placeholderTextColor={C.muted}
            value={query}
            onChangeText={setQuery}
            style={s.input}
          />
          {rows.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Open conversation ${item.title}`}
              disabled={!!busy}
              onPress={() => open(item.id)}
              style={s.thread}
            >
              {item.kind === "direct" &&
              item.participants.some((p) => p.id !== api.userId) ? (
                <PersonAvatar
                  person={personFor(
                    item.participants.find((p) => p.id !== api.userId)!.id,
                    item.participants.find((p) => p.id !== api.userId),
                  )}
                  size={52}
                />
              ) : (
                <Avatar item={teamItem(item)} size={52} />
              )}
              <View style={s.threadCopy}>
                <Text style={s.threadTitle}>{item.title}</Text>
                <Text numberOfLines={2} style={s.hint}>
                  {item.participants.map((p) => p.name).join(", ")}
                </Text>
                <Text style={s.time}>
                  {new Date(item.updated_at).toLocaleString()}
                </Text>
              </View>
              <ChevronRight size={18} color={C.blue} />
            </Pressable>
          ))}
          {!rows.length && (
            <View style={s.empty}>
              <MessageSquare size={30} color={C.muted} />
              <Text style={s.hint}>
                {query
                  ? "No conversations match your search."
                  : "No staff conversations yet."}
              </Text>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.light },
  flex: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 5,
    minHeight: 56,
    backgroundColor: C.navy,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    justifyContent: "center",
    gap: 2,
  },
  heading: { fontSize: 16, fontWeight: "600", color: "#fff" },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted },
  icon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  plus: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: C.red,
    alignItems: "center",
    justifyContent: "center",
  },
  empty: {
    flex: 1,
    padding: 28,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
  },
  content: { padding: 18, gap: 14 },
  input: {
    backgroundColor: "#f1f5fb",
    borderWidth: 1,
    borderColor: "#e7ebf0",
    borderRadius: 14,
    padding: 12,
    fontSize: 16,
    color: C.navy,
    minHeight: 46,
  },
  thread: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 16,
    backgroundColor: "#f1f5fb",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  threadCopy: { flex: 1, minWidth: 0, gap: 4 },
  threadTitle: { fontSize: 17, fontWeight: "600", color: C.navy },
  time: { fontSize: 10, color: C.muted },
  errorBox: { padding: 12, backgroundColor: "#fff0eb", gap: 7 },
  error: { fontSize: 13, lineHeight: 19, color: C.red },
  button: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: "#edf4ff",
    padding: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontSize: 12, fontWeight: "600", color: "#1e5fc4" },
  primary: { backgroundColor: "#246bd8" },
  white: { color: "#fff" },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.65 },
  intro: { fontSize: 14, lineHeight: 21, color: C.navy },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  choice: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 9,
    paddingHorizontal: 19,
    justifyContent: "center",
  },
  chosen: { backgroundColor: "#eaf1ff", borderColor: C.blue },
  label: { fontSize: 12, fontWeight: "700", color: C.navy },
  person: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 68,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  personName: { fontSize: 16, color: C.navy, flex: 1 },
  check: {
    width: 23,
    height: 23,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#b6c6db",
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: { backgroundColor: C.blue, borderColor: C.blue },
  confirm: {
    padding: 12,
    backgroundColor: "#edf3ff",
    borderRadius: 10,
    gap: 9,
  },
  body: { fontSize: 14, lineHeight: 21, color: C.navy },
  threadInfo: { padding: 10, backgroundColor: "#dce7f5", gap: 8 },
  members: { gap: 8 },
  memberChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 9,
    paddingVertical: 4,
    borderRadius: 18,
    backgroundColor: "#f4f7f9",
  },
  memberName: { fontSize: 12, color: "#49616a" },
  memberIdentity: { flexDirection: "row", alignItems: "center", gap: 9 },
  manage: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
    backgroundColor: "#E6EEF8",
  },
  manageLabel: { fontSize: 13, fontWeight: "600", color: "#344D6C" },
  remove: { minHeight: 44, paddingHorizontal: 6, justifyContent: "center" },
  removeLabel: { color: "#AF1839", fontSize: 13, fontWeight: "600" },
  manageRow: {
    gap: 7,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  messages: { padding: 13, gap: 12 },
  latest: {
    fontSize: 11,
    color: C.muted,
    textAlign: "center",
    marginBottom: 5,
  },
  bubble: {
    alignSelf: "flex-start",
    maxWidth: "94%",
    padding: 12,
    gap: 6,
    backgroundColor: "#f1f5fb",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 14,
    borderBottomLeftRadius: 4,
  },
  own: {
    alignSelf: "flex-end",
    backgroundColor: "#dfebff",
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 4,
  },
  author: { fontSize: 12, fontWeight: "700", color: C.blue },
  quote: {
    backgroundColor: "#f3f7fe",
    padding: 8,
    borderRadius: 5,
  },
  quoteText: { fontSize: 12, color: C.muted, lineHeight: 18, flex: 1 },
  reply: {
    minHeight: 44,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 8,
  },
  composer: {
    padding: 10,
    gap: 5,
    backgroundColor: "#f1f5fb",
    borderTopWidth: 1,
    borderColor: C.line,
  },
  composeRow: { flexDirection: "row", gap: 8, alignItems: "flex-end" },
  messageInput: {
    flex: 1,
    minWidth: 0,
    maxHeight: 120,
    textAlignVertical: "top",
    backgroundColor: C.light,
  },
  send: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: C.blue,
    alignItems: "center",
    justifyContent: "center",
  },
  replyPreview: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 9,
    backgroundColor: "#edf3ff",
  },
  readOnly: {
    padding: 14,
    color: C.muted,
    fontSize: 12,
    backgroundColor: "#f1f5fb",
  },
});
