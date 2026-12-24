import Dispatch from "./Dispatch";
import Purchasing from "./Purchasing";
import JobFiles from "./JobFiles";
import type { ThreadConfig } from "../../field-preview/messaging";
import { PrivateSheet, useExitGuard, type ExitGuard } from "./ScreenSafety";
import { KIcon } from "./Navigation";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  Check,
  Clock3,
  BriefcaseBusiness,
  MessageCircle,
  ClipboardList,
  Package,
  Plus,
  Ellipsis,
  ArrowUp,
  AtSign,
  ChevronRight,
  RefreshCw,
  Reply,
  X,
} from "lucide-react-native";
import ChatOpening from "./ChatOpening";
import type { RoomAPI, RoomData } from "../../field-preview/room";

type Props = {
  renderHeader?: (controls: {
    onView: () => void;
    onRefresh: () => void;
    busy: boolean;
  }) => React.ReactNode;
  messaging?: ThreadConfig;
  api: RoomAPI;
  jobId: string;
  initialOrder?: string;
  initial: "Chat" | "Overview" | "Task" | "Tasks" | "Materials";
  exitGuard?: ExitGuard;
  onSection?: (chat: boolean) => void;
  onJobChange?: (job: RoomData["job"]) => void;
  onUpdate?: (text: string, createdAt: string) => void;
};
const C = {
  navy: "#12233F",
  blue: "#2459bd",
  red: "#c03924",
  light: "#E8EFF8",
  line: "#dce5f0",
  muted: "#536780",
};
const date = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const validDate = (value: string) =>
  !value ||
  (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value);
const displayDate = (value: string | null) =>
  value
    ? new Date(
        value.length === 10 ? value + "T12:00:00" : value,
      ).toLocaleDateString()
    : "Not scheduled";
const readableStatus = (value: string) => {
  const labels: Record<string, string> = {
    todo: "To do",
    in_progress: "In progress",
    in_review: "In review",
    done: "Completed",
    completed: "Completed",
  };
  return (
    labels[value] ||
    value.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase())
  );
};
const scheduledLabel = (value: string | null) => {
  if (!value) return "Not scheduled";
  const day = value.slice(0, 10);
  if (day === date(0)) return "Today";
  if (day === date(1)) return "Tomorrow";
  return displayDate(value);
};
function Button({
  label,
  onPress,
  disabled,
  primary,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  children?: React.ReactNode;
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
      {children}
      <Text style={[s.buttonText, primary && s.white]}>{label}</Text>
    </Pressable>
  );
}
export default function JobRoom(props: Props) {
  return <Room key={props.jobId} {...props} />;
}
function Room({
  messaging,
  api,
  renderHeader,
  jobId,
  initial,
  initialOrder,
  onJobChange,
  onUpdate,
  onSection,
  exitGuard,
}: Props) {
  const [orderText, setOrderText] = useState(initialOrder || "");
  type Section =
    "Chat" | "Overview" | "Tasks" | "Materials" | "Orders" | "Files";
  const [tab, setTab] = useState<Section>(
      initial === "Task" ? "Tasks" : initial,
    ),
    [data, setData] = useState<RoomData | null>(null);
  const [openingChat, setOpeningChat] = useState(false);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [stale, setStale] = useState(false),
    [busy, setBusy] = useState("");
  const [text, setText] = useState(""),
    [quote, setQuote] = useState("");
  const [title, setTitle] = useState(""),
    [assignee, setAssignee] = useState<string | null>(null),
    [due, setDue] = useState(""),
    [taskOpen, setTaskOpen] = useState(initial === "Task"),
    [notice, setNotice] = useState("");
  useEffect(() => {
    onSection?.(tab === "Chat");
  }, [tab, onSection]);
  const [selectedMessage, setSelectedMessage] = useState<string | null>(null);
  const [composerMenu, setComposerMenu] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const alive = useRef(true),
    lock = useRef(false),
    transcriptPending = useRef(false),
    readLock = useRef(false),
    serial = useRef(0),
    following = useRef(true);
  const log = useRef<ScrollView>(null),
    field = useRef<TextInput>(null);
  const postRequest = useRef<{ signature: string; id: string } | null>(null),
    taskRequest = useRef<{ signature: string; id: string } | null>(null);
  const [rich, setRich] = useState({ dirty: false, saving: false });
  const draftChange = React.useCallback(
    (dirty: boolean, saving: boolean) =>
      setRich((old) =>
        old.dirty === dirty && old.saving === saving ? old : { dirty, saving },
      ),
    [],
  );
  function showSection(
    next: "Overview" | "Tasks" | "Materials" | "Orders",
    task?: string,
  ) {
    const go = () => {
      if (next === "Orders") setOrderText(task || "");
      else if (task) {
        setTitle(task.slice(0, 160));
        setTaskOpen(true);
      }
      setTab(next);
    };
    if ((rich.dirty || rich.saving) && exitGuard?.current)
      exitGuard.current(go);
    else go();
  }
  useExitGuard(
    exitGuard,
    !!(text || quote || title || assignee || due || rich.dirty),
    !!busy || rich.saving,
  );
  const chatOpen = useRef(tab === "Chat");
  useEffect(() => {
    chatOpen.current = tab === "Chat";
  }, [tab]);
  const revoked = () => {
    // A denied details request must also invalidate any pending workspace load.
    serial.current++;
    readLock.current = false;
    setOpeningChat(false);
    setLoading(false);
    messaging?.purge?.({ kind: "job", id: jobId });
    setData(null);
    setOrderText("");
    setSelectedMessage(null);
    setComposerMenu(false);
    setShowPeople(false);
    setText("");
    setQuote("");
    setTitle("");
    setAssignee(null);
    setDue("");
    setTaskOpen(false);
    postRequest.current = null;
    taskRequest.current = null;
    setNotice("");
    setStale(true);
    setError(
      "Access to this job is unavailable. Job details and drafts have been cleared.",
    );
  };
  async function refresh(
    force = false,
    silent = false,
    transcriptOnly = false,
  ) {
    if (readLock.current) {
      if (transcriptOnly && chatOpen.current) transcriptPending.current = true;
      return;
    }
    if (lock.current && !force) return;
    readLock.current = true;
    const version = ++serial.current;
    if (alive.current && !silent) setLoading(true);
    try {
      if (
        transcriptOnly &&
        api.transcript &&
        data &&
        !stale &&
        !loading &&
        chatOpen.current
      ) {
        const rows = await api.transcript(jobId);
        if (
          !alive.current ||
          version !== serial.current ||
          !chatOpen.current ||
          AppState.currentState !== "active"
        )
          return;
        const people = new Map(
          data.messages.filter((m) => m.authorId).map((m) => [m.authorId, m]),
        );
        const messages = rows.map((m) => {
          const known = m.authorId && people.get(m.authorId);
          return known
            ? { ...m, author: known.author, portrait: known.portrait }
            : m;
        });
        messaging?.recent?.confirm(
          { kind: "job", id: jobId },
          messages.slice(-10).map((m) => ({ id: m.id, text: m.content })),
        );
        setData((old) =>
          old && old.role === data.role ? { ...old, messages } : old,
        );
        const last = messages.at(-1);
        if (last) onUpdate?.(last.content, last.created_at);
        return;
      }
      const next = await api.load(
        jobId,
        !data && messaging && tab === "Chat" && !initialOrder
          ? (chat) => {
              if (!alive.current || version !== serial.current) return;
              setOpeningChat(true);
              setData(chat);
            }
          : silent && messaging && chatOpen.current
            ? (chat) => {
                // The scoped chat is ready before materials and tasks.
                if (
                  !alive.current ||
                  version !== serial.current ||
                  !chatOpen.current
                )
                  return;
                setData((old) =>
                  old && old.role === chat.role
                    ? { ...old, messages: chat.messages }
                    : old,
                );
              }
            : undefined,
      );
      if (alive.current && version === serial.current) {
        if (silent && chatOpen.current && AppState.currentState === "active")
          messaging?.recent?.confirm(
            { kind: "job", id: jobId },
            next.messages
              .slice(-10)
              .map((m) => ({ id: m.id, text: m.content })),
          );
        setData(next);
        onJobChange?.(next.job);
        const latest = next.messages.at(-1);
        if (latest && chatOpen.current)
          onUpdate?.(latest.content, latest.created_at);
        setStale(false);
        setError("");
      }
    } catch (e) {
      if (alive.current && version === serial.current) {
        messaging?.recent?.forget({ kind: "job", id: jobId });
        if (e instanceof Error && e.message === "ACCESS") revoked();
        else {
          setStale(true);
          setError(
            "Could not refresh this job. Your drafts are kept here. Retry before making changes.",
          );
        }
      }
    } finally {
      if (alive.current && version === serial.current) {
        readLock.current = false;
        if (transcriptPending.current) {
          transcriptPending.current = false;
          if (chatOpen.current && AppState.currentState === "active")
            void refresh(false, true, true);
        }
        setOpeningChat(false);
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh(false, true);
    }, 30000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive.current = false;
      serial.current++;
      readLock.current = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [api, jobId]);
  useEffect(() => {
    setTab(initial === "Task" ? "Tasks" : initial);
    if (initial === "Task") setTaskOpen(true);
  }, [initial]);
  const openedOrder = useRef(false);
  useEffect(() => {
    if (!initialOrder || openedOrder.current || !data) return;
    openedOrder.current = true;
    if (data.canAssign && api.purchasing) setTab("Orders");
    else {
      setOrderText("");
      setError("You don’t have permission to prepare orders on this job.");
    }
  }, [initialOrder, data, api]);
  async function change(
    label: string,
    action: () => Promise<void>,
    success: () => void,
  ) {
    if (lock.current || readLock.current || stale || !data) return;
    lock.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
      if (alive.current) {
        success();
        setNotice(
          label === "Posting" ? "Update posted to the company." : "Job saved.",
        );
        await refresh(true);
      }
    } catch (e) {
      if (alive.current) {
        if (e instanceof Error && e.message === "ACCESS") revoked();
        else if (e instanceof Error && e.message === "CONFLICT") {
          await refresh(true);
          setError("This task changed. Review its latest state and try again.");
        } else
          setError(
            "Could not confirm the change. Your draft is kept. Retry with the same details to avoid duplicates.",
          );
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy("");
    }
  }
  const disabled = !!busy || loading || stale;
  const content = (quote ? `> ${quote}\n\n` : "") + text.trim();
  function post() {
    if (!data?.canPost || !text.trim() || content.length > 2000) return;
    if (postRequest.current?.signature !== content)
      postRequest.current = { signature: content, id: api.requestId() };
    const id = postRequest.current.id;
    void change(
      "Posting",
      () => api.post(jobId, content, id),
      () => {
        setText("");
        setQuote("");
        postRequest.current = null;
        following.current = true;
      },
    );
  }
  function createTask() {
    if (
      !data?.canAssign ||
      !title.trim() ||
      !validDate(due) ||
      (assignee && !data.people.some((person) => person.id === assignee))
    )
      return;
    const signature = JSON.stringify([title.trim(), assignee, due]);
    if (taskRequest.current?.signature !== signature)
      taskRequest.current = { signature, id: api.requestId() };
    const id = taskRequest.current.id;
    void change(
      "Creating task",
      () => api.createTask(jobId, title.trim(), assignee, due || null, id),
      () => {
        setTitle("");
        setAssignee(null);
        setDue("");
        setTaskOpen(false);
        taskRequest.current = null;
      },
    );
  }
  const cost = (value: number) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: data?.currency || "AUD",
      }).format(value);
    } catch {
      return `${data?.currency || ""} ${value.toFixed(2)}`;
    }
  };
  const header = renderHeader?.({
    onView: () => showSection("Overview"),
    onRefresh: () => void refresh(),
    busy: !!busy || loading,
  });
  if (!data)
    return (
      <View style={s.root}>
        {header}
        {loading && tab === "Chat" ? (
          <ChatOpening
            recent={messaging?.recent}
            target={{ kind: "job", id: jobId }}
          />
        ) : (
          <View style={s.empty}>
            {loading ? (
              <>
                <ActivityIndicator color={C.blue} />
                <Text style={s.muted}>Loading job…</Text>
              </>
            ) : (
              <>
                <Text accessibilityRole="alert" style={s.error}>
                  {error || "Job unavailable."}
                </Text>
                <Button label="Retry job" onPress={() => void refresh()} />
              </>
            )}
          </View>
        )}
      </View>
    );
  const sections: Section[] = ["Chat", "Overview", "Tasks", "Materials"];
  if (api.purchasing && data.canAssign) sections.push("Orders");
  if (api.files && messaging) sections.push("Files");
  return (
    <View style={s.root}>
      {header}
      {tab === "Chat" && !renderHeader && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View job"
          onPress={() => showSection("Overview")}
          style={s.ribbon}
        >
          <BriefcaseBusiness size={16} color={C.blue} />
          <Text numberOfLines={1} style={s.ribbonAddress}>
            {data.job.property_address || data.job.number}
          </Text>
          <Text style={s.ribbonLabel}>View job</Text>
          <ChevronRight size={16} color={C.blue} />
        </Pressable>
      )}
      {tab !== "Chat" && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={s.tabs}
        >
          {sections.map((label) => (
            <Pressable
              key={label}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === label }}
              onPress={() => setTab(label)}
              style={[s.tab, tab === label && s.tabActive]}
            >
              <Text style={[s.tabText, tab === label && s.activeText]}>
                {label}
              </Text>
            </Pressable>
          ))}
          {!renderHeader && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh job"
              disabled={!!busy || loading}
              onPress={() => void refresh()}
              style={s.refresh}
            >
              {loading ? (
                <ActivityIndicator color={C.blue} />
              ) : (
                <RefreshCw size={19} color={C.blue} />
              )}
            </Pressable>
          )}
        </ScrollView>
      )}
      {!!error && (
        <View style={s.errorBox}>
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
          <Button
            label="Retry refresh"
            onPress={() => void refresh()}
            disabled={!!busy || loading}
          />
        </View>
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.notice}>
          {notice}
        </Text>
      )}
      {tab === "Chat" && messaging ? (
        <messaging.Thread
          key={jobId}
          context={messaging}
          target={{ kind: "job", id: jobId }}
          messages={data.messages}
          writable={data.canPost}
          loading={loading && !openingChat}
          stale={stale}
          draftOnly={openingChat && !stale && !busy && data.canPost}
          disabled={disabled}
          onDraft={draftChange}
          revocation={revoked}
          refresh={() => refresh(false, true, true)}
          openJob={showSection}
          prepareOrder={
            data.canAssign && api.purchasing
              ? (body) => showSection("Orders", body)
              : undefined
          }
          createTask={
            data.canAssign ? (body) => showSection("Tasks", body) : undefined
          }
          extra={[
            ...data.tasks.map((t) => ({
              kind: "task" as const,
              id: t.id,
              label: t.title,
              hint: [t.assignee, t.due_date, t.status]
                .filter(Boolean)
                .join(" · "),
            })),
            ...data.materials.map((m) => ({
              kind: "material" as const,
              id: m.id,
              label: m.name,
              hint: [m.qty, m.unit].filter(Boolean).join(" "),
            })),
            ...data.people.map((p) => ({
              kind: "person" as const,
              id: p.id,
              label: p.name,
              hint: "Job contact",
            })),
          ]}
        />
      ) : tab === "Chat" ? (
        <>
          <View style={s.visibility}>
            <Text style={s.visibilityTitle}>Company-visible job updates</Text>
          </View>
          <ScrollView
            ref={log}
            style={s.flex}
            contentContainerStyle={s.chat}
            keyboardShouldPersistTaps="handled"
            onScroll={(event) => {
              const { layoutMeasurement, contentOffset, contentSize } =
                event.nativeEvent;
              following.current =
                layoutMeasurement.height + contentOffset.y >=
                contentSize.height - 70;
            }}
            scrollEventThrottle={100}
            onContentSizeChange={() => {
              if (following.current)
                log.current?.scrollToEnd({ animated: false });
            }}
            refreshControl={
              <RefreshControl
                refreshing={loading}
                onRefresh={() => void refresh()}
              />
            }
          >
            {!data.messages.length && (
              <View style={s.emptyThread}>
                <View style={s.emptyIcon}>
                  <MessageCircle size={27} color={C.blue} />
                </View>
                <Text style={s.heading}>Keep the job moving</Text>
                <Text style={s.emptyText}>
                  Share the first update with your team. Job updates appear here
                  for the company.
                </Text>
              </View>
            )}
            {data.messages.map((message, index) => {
              const day = new Date(message.created_at).toLocaleDateString(
                undefined,
                { day: "numeric", month: "short", year: "numeric" },
              );
              const previousDay = index
                ? new Date(
                    data.messages[index - 1].created_at,
                  ).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : null;
              const split = message.content.startsWith("> ")
                ? message.content.indexOf("\n\n")
                : -1;
              return (
                <React.Fragment key={message.id}>
                  {day !== previousDay && (
                    <View style={s.day}>
                      <Text style={s.dayText}>
                        {new Date(message.created_at).toDateString() ===
                        new Date().toDateString()
                          ? "Today"
                          : day}
                      </Text>
                    </View>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Message from ${message.author}. Open message actions`}
                    onLongPress={() => setSelectedMessage(message.id)}
                    onPress={() => setSelectedMessage(message.id)}
                    style={[s.bubble, message.mine && s.own]}
                  >
                    {!message.mine && (
                      <Text style={s.author}>{message.author}</Text>
                    )}
                    {split >= 0 && (
                      <View style={s.quotedMessage}>
                        <Text numberOfLines={3} style={s.quotedText}>
                          {message.content.slice(2, split)}
                        </Text>
                      </View>
                    )}
                    <Text selectable style={s.message}>
                      {split >= 0
                        ? message.content.slice(split + 2)
                        : message.content}
                    </Text>
                    <View style={s.messageMeta}>
                      <Text style={s.time}>
                        {new Date(message.created_at).toLocaleTimeString(
                          undefined,
                          { hour: "numeric", minute: "2-digit" },
                        )}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Message actions for ${message.author}`}
                        onPress={() => setSelectedMessage(message.id)}
                        style={s.more}
                      >
                        <Ellipsis size={18} color={C.muted} />
                      </Pressable>
                    </View>
                  </Pressable>
                </React.Fragment>
              );
            })}
          </ScrollView>
          {data.canPost ? (
            <View style={s.composer}>
              {!!quote && (
                <View style={s.quote}>
                  <Text numberOfLines={2} style={s.quoteText}>
                    {quote}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel reply"
                    disabled={!!busy}
                    style={s.refresh}
                    onPress={() => {
                      setQuote("");
                      postRequest.current = null;
                    }}
                  >
                    <X size={19} color={C.muted} />
                  </Pressable>
                </View>
              )}
              {composerMenu && (
                <View style={s.tools}>
                  <Button
                    label="Job details"
                    onPress={() => {
                      setTab("Overview");
                      setComposerMenu(false);
                    }}
                  >
                    <BriefcaseBusiness size={17} color={C.blue} />
                  </Button>
                  <Button
                    label="Tasks"
                    onPress={() => {
                      setTab("Tasks");
                      setComposerMenu(false);
                    }}
                  >
                    <ClipboardList size={17} color={C.blue} />
                  </Button>
                  <Button
                    label="Materials"
                    onPress={() => {
                      setTab("Materials");
                      setComposerMenu(false);
                    }}
                  >
                    <Package size={17} color={C.blue} />
                  </Button>
                </View>
              )}
              {showPeople && (
                <View style={s.mentionPanel}>
                  <Text style={s.hint}>Name references are text only.</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {data.people.map((person) => (
                      <Pressable
                        key={person.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Insert reference to ${person.name}`}
                        disabled={disabled}
                        style={s.nameChip}
                        onPress={() => {
                          setText((previous) =>
                            (
                              previous +
                              `${previous && !previous.endsWith(" ") ? " " : ""}@${person.name} `
                            ).slice(0, 2000),
                          );
                          postRequest.current = null;
                          setShowPeople(false);
                          field.current?.focus();
                        }}
                      >
                        <Text style={s.chipText}>@{person.name}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              )}
              <View style={s.composeRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Job shortcuts"
                  accessibilityState={{ expanded: composerMenu }}
                  onPress={() => setComposerMenu(!composerMenu)}
                  style={s.composeIcon}
                >
                  <Plus size={24} color={C.navy} />
                </Pressable>
                <View style={s.composeField}>
                  <TextInput
                    ref={field}
                    accessibilityLabel="Job update"
                    placeholder="Message…"
                    placeholderTextColor={C.muted}
                    value={text}
                    onChangeText={(value) => {
                      setText(value);
                      postRequest.current = null;
                    }}
                    editable={!busy}
                    multiline
                    numberOfLines={1}
                    maxLength={2000}
                    style={s.messageInput}
                  />
                  {!!data.people.length && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Insert a name reference"
                      accessibilityState={{ expanded: showPeople }}
                      disabled={disabled}
                      onPress={() => setShowPeople(!showPeople)}
                      style={s.composeIcon}
                    >
                      <AtSign size={20} color={C.muted} />
                    </Pressable>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send update"
                  accessibilityState={{
                    disabled: disabled || !text.trim() || content.length > 2000,
                  }}
                  disabled={disabled || !text.trim() || content.length > 2000}
                  onPress={post}
                  style={[
                    s.sendButton,
                    (disabled || !text.trim() || content.length > 2000) &&
                      s.disabled,
                  ]}
                >
                  <ArrowUp size={22} color="#fff" />
                </Pressable>
              </View>
              {content.length > 1800 && (
                <Text style={[s.hint, content.length > 2000 && s.error]}>
                  {content.length}/2000 characters
                </Text>
              )}
            </View>
          ) : (
            <Text style={s.readOnly}>
              Your role has read-only access to updates.
            </Text>
          )}
        </>
      ) : (
        <ScrollView
          key={tab}
          scrollEnabled={tab !== "Orders"}
          style={s.flex}
          contentContainerStyle={
            tab === "Orders"
              ? { flex: 1, backgroundColor: "#101a2a" }
              : s.overview
          }
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => void refresh()}
            />
          }
        >
          {tab === "Orders" && api.purchasing && data.canAssign && !stale && (
            <Purchasing
              api={api.purchasing}
              jobId={jobId}
              currency={data.currency}
              requestId={api.requestId}
              seed={orderText}
              onDenied={revoked}
              onChanged={() => void refresh()}
            />
          )}
          {tab === "Files" && api.files && messaging && !stale && (
            <JobFiles
              api={api.files}
              jobId={jobId}
              manager={data.canAssign}
              messaging={messaging}
              onDenied={revoked}
            />
          )}
          {tab === "Overview" && (
            <>
              <View style={[s.card, s.siteCard]}>
                <View style={s.siteInfo}>
                  <View style={s.statusRow}>
                    <View style={s.statusMarker} />
                    <Text style={s.eyebrow}>
                      {readableStatus(data.job.status)}
                    </Text>
                  </View>
                  <Text selectable style={s.siteAddress}>
                    {data.job.property_address ||
                      data.job.title ||
                      data.job.number}
                  </Text>
                  <View style={s.scheduleRow}>
                    <Clock3 size={15} color={C.blue} />
                    <Text style={s.scheduleText}>
                      {scheduledLabel(data.job.scheduled_date)}
                    </Text>
                  </View>
                </View>
                <Image
                  accessible={false}
                  source={require("./roof.png")}
                  style={s.siteImage}
                  resizeMode="cover"
                />
              </View>
              {api.dispatch && !stale && (
                <Dispatch
                  api={api.dispatch}
                  jobId={jobId}
                  role={data.role}
                  onChanged={() => void refresh()}
                  onDenied={revoked}
                />
              )}
              {(sections.includes("Orders") || sections.includes("Files")) && (
                <View
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                >
                  {sections.includes("Orders") && (
                    <Button
                      label="Stock and orders"
                      onPress={() => showSection("Orders")}
                    />
                  )}
                  {sections.includes("Files") && (
                    <Button label="Job files" onPress={() => setTab("Files")} />
                  )}
                </View>
              )}
              <View style={s.quickRow}>
                <Pressable
                  accessibilityRole="button"
                  style={[s.quick, s.quickPrimary]}
                  onPress={() => setTab("Chat")}
                >
                  <KIcon name="Chats" size={21} color="#fff" />
                  <Text style={[s.quickLabel, s.white]}>Chat</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  style={s.quick}
                  onPress={() => {
                    setTab("Tasks");
                    if (data.canAssign) setTaskOpen(true);
                  }}
                >
                  <KIcon name="Tasks" size={21} color={C.blue} />
                  <Text style={s.quickLabel}>
                    {data.canAssign ? "Task" : "Tasks"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  style={s.quick}
                  onPress={() => setTab("Materials")}
                >
                  <KIcon name="Orders" size={21} color={C.blue} />
                  <Text style={s.quickLabel}>Materials</Text>
                </Pressable>
              </View>
              <View style={s.card}>
                <View style={s.sectionHead}>
                  <Text style={s.sectionTitle}>Needs attention</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="View all tasks"
                    onPress={() => setTab("Tasks")}
                    style={s.sectionLink}
                  >
                    <Text style={s.linkText}>All tasks</Text>
                    <ChevronRight size={15} color={C.blue} />
                  </Pressable>
                </View>
                {!data.tasks.some(
                  (task) => !["done", "completed"].includes(task.status),
                ) && (
                  <Text style={s.hint}>
                    {data.tasks.length
                      ? "All recorded tasks are complete."
                      : "No tasks recorded for this job."}
                  </Text>
                )}
                {data.tasks
                  .filter(
                    (task) => !["done", "completed"].includes(task.status),
                  )
                  .slice(0, 2)
                  .map((task, index) => (
                    <Pressable
                      key={task.id}
                      accessibilityRole="button"
                      accessibilityLabel={`View task: ${task.title}`}
                      onPress={() => setTab("Tasks")}
                      style={[s.summaryRow, index > 0 && s.summaryDivider]}
                    >
                      <ClipboardList size={19} color={C.blue} />
                      <View style={s.summaryCopy}>
                        <Text style={s.summaryTitle}>{task.title}</Text>
                        <Text style={s.hint}>
                          {task.assignee || "Unassigned"}
                          {task.due_date
                            ? ` · Due ${scheduledLabel(task.due_date).toLowerCase()}`
                            : ""}
                        </Text>
                      </View>
                      <ChevronRight size={16} color={C.muted} />
                    </Pressable>
                  ))}
              </View>
              <View style={s.card}>
                <Text style={s.sectionTitle}>Site notes</Text>
                <View style={s.siteNote}>
                  <Text selectable style={s.noteText}>
                    {data.job.worker_notes || "No site notes recorded."}
                  </Text>
                </View>
                <View style={s.descriptionBlock}>
                  <Text style={s.summaryTitle}>
                    {data.job.title || "Job description"}
                  </Text>
                  <Text selectable style={s.noteText}>
                    {data.job.description || "No description recorded."}
                  </Text>
                  <Text style={s.hint}>{data.job.number}</Text>
                </View>
              </View>
              <View style={s.card}>
                <Text style={s.sectionTitle}>On this job</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="View job materials"
                  onPress={() => setTab("Materials")}
                  style={s.summaryRow}
                >
                  <Package size={19} color={C.blue} />
                  <View style={s.summaryCopy}>
                    <Text style={s.summaryTitle}>Materials</Text>
                    <Text style={s.hint}>
                      {data.materials.length
                        ? `${data.materials.length} recorded ${data.materials.length === 1 ? "item" : "items"}`
                        : "No materials recorded"}
                    </Text>
                  </View>
                  <ChevronRight size={16} color={C.muted} />
                </Pressable>
              </View>
            </>
          )}
          {tab === "Tasks" && (
            <>
              <View style={s.sectionHead}>
                <Text style={s.heading}>
                  Tasks{" "}
                  <Text style={s.hint}>
                    {
                      data.tasks.filter((task) =>
                        ["done", "completed"].includes(task.status),
                      ).length
                    }
                    /{data.tasks.length} complete
                  </Text>
                </Text>
                {data.canAssign && (
                  <Button
                    label={taskOpen ? "Close task form" : "Add task"}
                    disabled={!!busy}
                    onPress={() => setTaskOpen(!taskOpen)}
                  />
                )}
              </View>
              {taskOpen && data.canAssign && (
                <View style={s.card}>
                  <Text style={s.hint}>
                    This creates a shared task on the company board.
                  </Text>
                  <Text style={s.label}>Task description</Text>
                  <TextInput
                    accessibilityLabel="Task description"
                    value={title}
                    onChangeText={(value) => {
                      setTitle(value);
                      taskRequest.current = null;
                    }}
                    editable={!busy}
                    maxLength={160}
                    multiline
                    style={s.input}
                  />
                  <Text style={s.label}>Assign to</Text>
                  <View style={s.actions}>
                    <Choice
                      label="Unassigned"
                      selected={!assignee}
                      disabled={!!busy}
                      onPress={() => {
                        setAssignee(null);
                        taskRequest.current = null;
                      }}
                    />
                    {data.people.map((person) => (
                      <Choice
                        key={person.id}
                        label={person.name}
                        selected={assignee === person.id}
                        disabled={!!busy}
                        onPress={() => {
                          setAssignee(person.id);
                          taskRequest.current = null;
                        }}
                      />
                    ))}
                  </View>
                  <Text style={s.label}>Due date</Text>
                  <View style={s.actions}>
                    {[
                      ["No due date", ""],
                      ["Today", date(0)],
                      ["Tomorrow", date(1)],
                      ["In 7 days", date(7)],
                    ].map(([label, value]) => (
                      <Choice
                        key={label}
                        label={label}
                        selected={due === value}
                        disabled={!!busy}
                        onPress={() => {
                          setDue(value);
                          taskRequest.current = null;
                        }}
                      />
                    ))}
                  </View>
                  <TextInput
                    accessibilityLabel="Custom due date YYYY-MM-DD"
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={C.muted}
                    autoCapitalize="none"
                    value={due}
                    maxLength={10}
                    editable={!busy}
                    onChangeText={(value) => {
                      setDue(value);
                      taskRequest.current = null;
                    }}
                    style={s.input}
                  />
                  {!validDate(due) && (
                    <Text accessibilityRole="alert" style={s.error}>
                      Enter a valid date as YYYY-MM-DD.
                    </Text>
                  )}
                  <Button
                    label={
                      busy === "Creating task"
                        ? "Creating task…"
                        : "Create task"
                    }
                    primary
                    disabled={
                      disabled ||
                      !title.trim() ||
                      !validDate(due) ||
                      (!!assignee &&
                        !data.people.some((p) => p.id === assignee))
                    }
                    onPress={createTask}
                  />
                </View>
              )}
              {!data.tasks.length && (
                <Text style={s.emptyText}>No tasks recorded for this job.</Text>
              )}
              {data.tasks.map((task) => {
                const done = ["done", "completed"].includes(task.status);
                return (
                  <View key={task.id} style={s.card}>
                    <Text style={s.taskTitle}>
                      {done ? "✓ " : ""}
                      {task.title}
                    </Text>
                    <Text style={s.hint}>
                      {task.assignee || "Unassigned"} ·{" "}
                      {task.due_date
                        ? "Due " + displayDate(task.due_date)
                        : "No due date"}
                    </Text>
                    <Text style={s.hint}>{readableStatus(task.status)}</Text>
                    {task.canUpdate && (
                      <Button
                        label={done ? "Reopen task" : "Complete task"}
                        disabled={disabled}
                        onPress={() =>
                          void change(
                            "Updating task",
                            () =>
                              api.setDone(
                                jobId,
                                task.id,
                                task.updated_at,
                                !done,
                              ),
                            () => {},
                          )
                        }
                      >
                        <Check size={16} color={C.blue} />
                      </Button>
                    )}
                  </View>
                );
              })}
            </>
          )}
          {tab === "Materials" && (
            <>
              <Text style={s.heading}>Materials</Text>
              {api.purchasing && data.canAssign && (
                <Button
                  primary
                  label="Check stock and prepare order"
                  onPress={() => showSection("Orders")}
                />
              )}
              {!data.materials.length && (
                <Text style={s.emptyText}>
                  No materials recorded for this job.
                </Text>
              )}
              {data.materials.map((material) => (
                <View key={material.id} style={s.card}>
                  <Text style={s.taskTitle}>{material.name}</Text>
                  <Text style={s.detail}>
                    {material.qty} {material.unit || "units"}
                  </Text>
                  {["owner", "admin"].includes(data.role) &&
                    material.unit_cost !== undefined &&
                    Number.isFinite(material.unit_cost) && (
                      <Text style={s.cost}>
                        {cost(material.unit_cost)} per unit ·{" "}
                        {cost(material.qty * material.unit_cost)} total
                      </Text>
                    )}
                </View>
              ))}
            </>
          )}
        </ScrollView>
      )}
      <PrivateSheet
        visible={!!selectedMessage}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedMessage(null)}
      >
        <View style={s.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close message actions"
            style={s.modalDismiss}
            onPress={() => setSelectedMessage(null)}
          />
          <View accessibilityViewIsModal style={s.sheet}>
            <View style={s.sheetHandle} />
            <View style={s.sectionHead}>
              <Text style={s.heading}>Message actions</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close message actions"
                style={s.composeIcon}
                onPress={() => setSelectedMessage(null)}
              >
                <X size={22} color={C.navy} />
              </Pressable>
            </View>
            {(() => {
              const message = data.messages.find(
                (item) => item.id === selectedMessage,
              );
              if (!message)
                return (
                  <Text style={s.hint}>
                    This message is no longer available.
                  </Text>
                );
              return (
                <>
                  <View style={s.messageExcerpt}>
                    <Text style={s.author}>
                      {message.mine ? "You" : message.author}
                    </Text>
                    <Text selectable numberOfLines={5} style={s.message}>
                      {message.content}
                    </Text>
                    <Text style={s.hint}>
                      {new Date(message.created_at).toLocaleString()}
                    </Text>
                  </View>
                  {data.canPost && (
                    <Button
                      label="Reply"
                      disabled={disabled}
                      onPress={() => {
                        setQuote(
                          `${message.author}: ${message.content.replace(/\s+/g, " ").slice(0, 240)}`,
                        );
                        postRequest.current = null;
                        setSelectedMessage(null);
                        setTab("Chat");
                        setTimeout(() => field.current?.focus(), 150);
                      }}
                    >
                      <Reply size={20} color={C.blue} />
                    </Button>
                  )}
                  {data.canAssign && (
                    <Button
                      label="Create task from message"
                      disabled={disabled}
                      onPress={() => {
                        setTitle(message.content.slice(0, 160));
                        setTaskOpen(true);
                        taskRequest.current = null;
                        setSelectedMessage(null);
                        setTab("Tasks");
                      }}
                    >
                      <ClipboardList size={20} color={C.blue} />
                    </Button>
                  )}
                  <Text style={s.hint}>
                    Company-visible update. Confirm sender identity separately
                    for approvals.
                  </Text>
                </>
              );
            })()}
          </View>
        </View>
      </PrivateSheet>
    </View>
  );
}
function Choice({
  label,
  selected,
  onPress,
  disabled,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.choice, selected && s.selected]}
    >
      <Text style={[s.chipText, selected && s.activeText]}>{label}</Text>
    </Pressable>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.light },
  siteCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
  },
  siteInfo: { flex: 1, gap: 6 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusMarker: {
    width: 7,
    height: 7,
    borderRadius: 2,
    backgroundColor: C.blue,
  },
  siteAddress: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "700",
    letterSpacing: -0.4,
    color: C.navy,
  },
  siteImage: { width: 85, height: 92, borderRadius: 12 },
  scheduleRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 32,
    gap: 5,
  },
  scheduleText: { color: "#284e85", fontSize: 13, fontWeight: "600" },
  sectionTitle: {
    color: C.navy,
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  sectionLink: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: 3,
    marginVertical: -8,
  },
  linkText: { color: C.blue, fontSize: 13, fontWeight: "600" },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 58,
    paddingVertical: 9,
  },
  summaryDivider: { borderTopWidth: 1, borderTopColor: C.line },
  summaryCopy: { flex: 1, gap: 4 },
  summaryTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "600",
    color: C.navy,
  },
  siteNote: {
    backgroundColor: "#f2f6fc",
    borderRadius: 10,
    padding: 11,
    marginTop: 3,
  },
  noteText: { fontSize: 14, lineHeight: 21, color: "#435773" },
  descriptionBlock: {
    borderTopWidth: 1,
    borderTopColor: C.line,
    paddingTop: 11,
    gap: 5,
  },
  ribbon: {
    minHeight: 43,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    backgroundColor: "#fff",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  ribbonAddress: { flex: 1, fontSize: 12, color: C.navy },
  ribbonLabel: { fontSize: 12, color: C.blue, fontWeight: "600" },
  day: {
    alignSelf: "center",
    paddingHorizontal: 11,
    paddingVertical: 5,
    backgroundColor: "#e8eef7",
    borderRadius: 8,
    marginVertical: 5,
  },
  dayText: { fontSize: 11, fontWeight: "500", color: C.muted },
  messageMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    marginBottom: -10,
    marginTop: -7,
    marginRight: -10,
  },
  more: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  quotedMessage: {
    backgroundColor: "#eef3fa",
    borderRadius: 8,
    padding: 9,
  },
  emptyThread: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#e3edfc",
    marginBottom: 14,
  },
  composeRow: { flexDirection: "row", alignItems: "flex-end", gap: 5 },
  composeIcon: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  composeField: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: "#f0f4fa",
    borderRadius: 24,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.blue,
    justifyContent: "center",
    alignItems: "center",
  },
  tools: { flexDirection: "row", gap: 6, flexWrap: "wrap", paddingBottom: 5 },
  mentionPanel: { gap: 5, paddingHorizontal: 6 },
  quickRow: { flexDirection: "row", gap: 8 },
  quick: {
    flex: 1,
    minHeight: 63,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: "#fff",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  quickPrimary: { backgroundColor: C.navy, borderColor: C.navy },
  quickLabel: { fontSize: 12, fontWeight: "600", color: C.blue },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "#0c182b66",
  },
  modalDismiss: { flex: 1 },
  sheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    paddingBottom: 32,
    gap: 12,
    maxHeight: "85%",
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#c5d0df",
    alignSelf: "center",
  },
  messageExcerpt: {
    backgroundColor: C.light,
    borderColor: C.blue,
    borderRadius: 9,
    padding: 12,
    gap: 7,
  },
  flex: { flex: 1 },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 16,
  },
  muted: { color: C.muted },
  tabs: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  tab: {
    minHeight: 48,
    flexGrow: 1,
    marginHorizontal: 6,
    alignItems: "center",
    paddingHorizontal: 3,
    justifyContent: "center",
    borderBottomWidth: 3,
    borderColor: "transparent",
  },
  tabActive: { borderColor: C.red },
  tabText: { fontSize: 13, fontWeight: "600", color: C.muted },
  activeText: { color: C.blue },
  refresh: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: "auto",
  },
  visibility: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: "center",
  },
  visibilityTitle: { fontSize: 11, color: C.muted },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted, flexShrink: 1 },
  errorBox: { backgroundColor: "#fff1ed", padding: 12, gap: 6 },
  error: { color: "#a12e21", fontSize: 13, lineHeight: 19 },
  notice: {
    padding: 9,
    color: C.blue,
    fontSize: 12,
    backgroundColor: "#edf4ff",
  },
  chat: { paddingHorizontal: 13, paddingBottom: 16, gap: 10, flexGrow: 1 },
  latest: {
    textAlign: "center",
    color: C.muted,
    fontSize: 11,
    marginBottom: 5,
  },
  emptyText: { color: C.muted, fontSize: 13, lineHeight: 20, padding: 12 },
  bubble: {
    backgroundColor: "#fff",
    borderRadius: 13,
    shadowColor: C.navy,
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 2,
    borderBottomLeftRadius: 4,
    padding: 12,
    alignSelf: "flex-start",
    maxWidth: "88%",
    minWidth: 108,
    gap: 6,
  },
  own: {
    alignSelf: "flex-end",
    backgroundColor: "#dceaff",
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 4,
  },
  author: { fontSize: 13, fontWeight: "600", color: "#a33018" },
  message: { fontSize: 15, lineHeight: 22, color: C.navy },
  time: { fontSize: 11, color: C.muted },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  button: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: "#edf3ff",
    borderRadius: 9,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  buttonText: { fontSize: 12, fontWeight: "600", color: C.blue },
  primary: { backgroundColor: C.blue },
  white: { color: "#fff" },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  composer: {
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 7,
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderColor: C.line,
  },
  input: {
    borderWidth: 1,
    borderColor: "#c4d3e6",
    borderRadius: 10,
    padding: 11,
    color: C.navy,
    fontSize: 16,
    backgroundColor: "#fff",
    minHeight: 44,
  },
  messageInput: {
    flex: 1,
    maxHeight: 110,
    minHeight: 44,
    paddingVertical: 11,
    paddingLeft: 14,
    paddingRight: 8,
    textAlignVertical: "top",
    color: C.navy,
    fontSize: 16,
    lineHeight: 22,
  },
  quote: {
    flexDirection: "row",
    alignItems: "center",
    borderColor: C.blue,
    paddingLeft: 9,
    backgroundColor: "#edf3ff",
  },
  quoteText: { fontSize: 12, color: C.muted, flex: 1 },
  quotedText: { fontSize: 12, lineHeight: 18, color: C.muted },
  sendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  nameChip: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 10,
    marginRight: 6,
    borderRadius: 8,
    backgroundColor: C.light,
  },
  chipText: { fontSize: 12, color: C.muted },
  readOnly: {
    padding: 14,
    color: C.muted,
    fontSize: 12,
    backgroundColor: "#fff",
  },
  overview: {
    paddingHorizontal: 13,
    paddingTop: 14,
    paddingBottom: 24,
    gap: 12,
  },
  card: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  eyebrow: { fontSize: 12, color: C.blue, fontWeight: "600" },
  title: { fontSize: 20, lineHeight: 27, color: C.navy, fontWeight: "700" },
  detail: { fontSize: 14, lineHeight: 21, color: C.navy },
  label: { fontSize: 12, fontWeight: "700", color: C.muted, marginTop: 5 },
  heading: { fontSize: 17, fontWeight: "700", color: C.navy },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  taskTitle: { fontSize: 15, fontWeight: "600", color: C.navy, lineHeight: 22 },
  cost: { fontSize: 13, color: C.blue },
  choice: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 9,
  },
  selected: { borderColor: C.blue, backgroundColor: "#eaf1ff" },
});
