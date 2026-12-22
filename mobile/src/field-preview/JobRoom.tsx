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
  Check,
  ChevronRight,
  RefreshCw,
  Reply,
  Send,
  X,
} from "lucide-react-native";
import type { RoomAPI, RoomData } from "../../field-preview/room";

type Props = {
  api: RoomAPI;
  jobId: string;
  initial: "Chat" | "Overview" | "Task";
};
const C = {
  navy: "#162339",
  blue: "#2459bd",
  red: "#c03924",
  light: "#f3f6fa",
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
function Room({ api, jobId, initial }: Props) {
  const [tab, setTab] = useState(initial === "Task" ? "Overview" : initial),
    [data, setData] = useState<RoomData | null>(null);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [stale, setStale] = useState(false),
    [busy, setBusy] = useState("");
  const [text, setText] = useState(""),
    [quote, setQuote] = useState(""),
    [confirm, setConfirm] = useState(false);
  const [title, setTitle] = useState(""),
    [assignee, setAssignee] = useState<string | null>(null),
    [due, setDue] = useState(""),
    [taskOpen, setTaskOpen] = useState(initial === "Task"),
    [notice, setNotice] = useState("");
  const alive = useRef(true),
    lock = useRef(false),
    readLock = useRef(false),
    serial = useRef(0),
    following = useRef(true);
  const log = useRef<ScrollView>(null),
    field = useRef<TextInput>(null);
  const postRequest = useRef<{ signature: string; id: string } | null>(null),
    taskRequest = useRef<{ signature: string; id: string } | null>(null);
  const revoked = () => {
    setData(null);
    setText("");
    setQuote("");
    setTitle("");
    setAssignee(null);
    setDue("");
    setTaskOpen(false);
    setConfirm(false);
    postRequest.current = null;
    taskRequest.current = null;
    setNotice("");
    setStale(true);
    setError(
      "Access to this job is unavailable. Job details and drafts have been cleared.",
    );
  };
  async function refresh(force = false) {
    if (readLock.current || (lock.current && !force)) return;
    readLock.current = true;
    const version = ++serial.current;
    if (alive.current) setLoading(true);
    try {
      const next = await api.load(jobId);
      if (alive.current && version === serial.current) {
        setData(next);
        setStale(false);
        setError("");
        if (!next.canPost) setConfirm(false);
      }
    } catch (e) {
      if (alive.current && version === serial.current) {
        if (e instanceof Error && e.message === "ACCESS") revoked();
        else {
          setStale(true);
          setError(
            "Could not refresh this job. Your drafts are kept here. Retry before making changes.",
          );
        }
      }
    } finally {
      readLock.current = false;
      if (alive.current && version === serial.current) setLoading(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, 30000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive.current = false;
      serial.current++;
      clearInterval(timer);
      subscription.remove();
    };
  }, [api, jobId]);
  useEffect(() => setTab(initial === "Task" ? "Overview" : initial), [initial]);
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
        setConfirm(false);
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
  if (!data)
    return (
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
    );
  return (
    <View style={s.root}>
      <View style={s.tabs}>
        {(["Chat", "Overview"] as const).map((label) => (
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
      </View>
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
      {tab === "Chat" ? (
        <>
          <View style={s.visibility}>
            <Text style={s.visibilityTitle}>Company-visible job updates</Text>
            <Text style={s.hint}>
              Shared across the company. Keep sensitive details out. Confirm
              sender identity separately for approvals.
            </Text>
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
            <Text style={s.latest}>
              Latest {data.messages.length} updates · Refreshes while open
            </Text>
            {!data.messages.length && (
              <Text style={s.emptyText}>No job updates yet.</Text>
            )}
            {data.messages.map((message) => (
              <View key={message.id} style={[s.bubble, message.mine && s.own]}>
                <Text style={s.author}>{message.author}</Text>
                <Text selectable style={s.message}>
                  {message.content}
                </Text>
                <Text style={s.time}>
                  {new Date(message.created_at).toLocaleString()}
                </Text>
                <View style={s.actions}>
                  {data.canPost && (
                    <Button
                      label="Reply"
                      disabled={disabled}
                      onPress={() => {
                        setQuote(
                          `${message.author}: ${message.content.replace(/\s+/g, " ").slice(0, 240)}`,
                        );
                        setConfirm(false);
                        postRequest.current = null;
                        field.current?.focus();
                      }}
                    >
                      <Reply size={15} color={C.blue} />
                    </Button>
                  )}
                  {data.canAssign && (
                    <Button
                      label="Create task"
                      disabled={disabled}
                      onPress={() => {
                        setTitle(message.content.slice(0, 160));
                        setTaskOpen(true);
                        taskRequest.current = null;
                        setTab("Overview");
                      }}
                    />
                  )}
                </View>
              </View>
            ))}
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
                      setConfirm(false);
                      postRequest.current = null;
                    }}
                  >
                    <X size={19} color={C.muted} />
                  </Pressable>
                </View>
              )}
              {confirm ? (
                <View style={s.confirm}>
                  <Text style={s.label}>Post this update to the company?</Text>
                  <ScrollView style={{ maxHeight: 110 }}>
                    <Text style={s.message}>{content}</Text>
                  </ScrollView>
                  <View style={s.actions}>
                    <Button
                      label="Edit update"
                      disabled={!!busy}
                      onPress={() => setConfirm(false)}
                    />
                    <Button
                      label={busy === "Posting" ? "Posting…" : "Confirm & post"}
                      primary
                      disabled={disabled}
                      onPress={post}
                    />
                  </View>
                </View>
              ) : (
                <>
                  <TextInput
                    ref={field}
                    accessibilityLabel="Job update"
                    placeholder="Write a job update…"
                    placeholderTextColor={C.muted}
                    value={text}
                    onChangeText={(value) => {
                      setText(value);
                      postRequest.current = null;
                    }}
                    editable={!busy}
                    multiline
                    maxLength={2000}
                    style={[s.input, s.messageInput]}
                  />
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {data.people.map((person) => (
                      <Pressable
                        key={person.id}
                        accessibilityLabel={`Insert reference to ${person.name}`}
                        accessibilityRole="button"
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
                        }}
                      >
                        <Text style={s.chipText}>@{person.name}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <View style={s.sendRow}>
                    <Text style={[s.hint, content.length > 2000 && s.error]}>
                      {content.length}/2000 · Name references are text only
                    </Text>
                    <Button
                      label="Review update"
                      primary
                      disabled={
                        disabled || !text.trim() || content.length > 2000
                      }
                      onPress={() => setConfirm(true)}
                    >
                      <Send size={15} color="#fff" />
                    </Button>
                  </View>
                </>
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
          style={s.flex}
          contentContainerStyle={s.overview}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => void refresh()}
            />
          }
        >
          <View style={s.card}>
            <Text style={s.eyebrow}>
              {data.job.number} · {data.job.status.replace(/_/g, " ")}
            </Text>
            <Text style={s.title}>{data.job.title || data.job.number}</Text>
            <Text selectable style={s.detail}>
              {data.job.property_address || "No address recorded"}
            </Text>
            <Text style={s.label}>Schedule</Text>
            <Text style={s.detail}>{displayDate(data.job.scheduled_date)}</Text>
            <Text style={s.label}>Description</Text>
            <Text selectable style={s.detail}>
              {data.job.description || "No description recorded"}
            </Text>
            <Text style={s.label}>Worker notes</Text>
            <Text selectable style={s.detail}>
              {data.job.worker_notes || "No worker notes recorded"}
            </Text>
          </View>
          <View style={s.sectionHead}>
            <Text style={s.heading}>Tasks</Text>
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
                  busy === "Creating task" ? "Creating task…" : "Create task"
                }
                primary
                disabled={
                  disabled ||
                  !title.trim() ||
                  !validDate(due) ||
                  (!!assignee && !data.people.some((p) => p.id === assignee))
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
                <Text style={s.hint}>{task.status.replace(/_/g, " ")}</Text>
                {task.canUpdate && (
                  <Button
                    label={done ? "Reopen task" : "Complete task"}
                    disabled={disabled}
                    onPress={() =>
                      void change(
                        "Updating task",
                        () =>
                          api.setDone(jobId, task.id, task.updated_at, !done),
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
          <Text style={s.heading}>Materials</Text>
          {!data.materials.length && (
            <Text style={s.emptyText}>No materials recorded for this job.</Text>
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
        </ScrollView>
      )}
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
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  tab: {
    minHeight: 48,
    paddingHorizontal: 20,
    justifyContent: "center",
    borderBottomWidth: 3,
    borderColor: "transparent",
  },
  tabActive: { borderColor: C.red },
  tabText: { fontSize: 15, fontWeight: "600", color: C.muted },
  activeText: { color: C.blue },
  refresh: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: "auto",
  },
  visibility: { backgroundColor: "#eaf1ff", padding: 12, gap: 3 },
  visibilityTitle: { fontSize: 12, fontWeight: "700", color: C.navy },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted, flexShrink: 1 },
  errorBox: { backgroundColor: "#fff1ed", padding: 12, gap: 6 },
  error: { color: "#a12e21", fontSize: 13, lineHeight: 19 },
  notice: {
    padding: 9,
    color: C.blue,
    fontSize: 12,
    backgroundColor: "#edf4ff",
  },
  chat: { padding: 13, gap: 12 },
  latest: {
    textAlign: "center",
    color: C.muted,
    fontSize: 11,
    marginBottom: 5,
  },
  emptyText: { color: C.muted, fontSize: 13, lineHeight: 20, padding: 12 },
  bubble: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 14,
    borderBottomLeftRadius: 4,
    padding: 12,
    alignSelf: "flex-start",
    maxWidth: "96%",
    gap: 6,
  },
  own: {
    alignSelf: "flex-end",
    backgroundColor: "#dfebff",
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 4,
  },
  author: { fontSize: 12, fontWeight: "700", color: C.blue },
  message: { fontSize: 14, lineHeight: 21, color: C.navy },
  time: { fontSize: 10, color: C.muted },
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
    padding: 10,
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
    maxHeight: 110,
    minHeight: 48,
    textAlignVertical: "top",
    backgroundColor: C.light,
  },
  quote: {
    flexDirection: "row",
    alignItems: "center",
    borderLeftWidth: 3,
    borderColor: C.blue,
    paddingLeft: 9,
    backgroundColor: "#edf3ff",
  },
  quoteText: { fontSize: 12, color: C.muted, flex: 1 },
  confirm: { gap: 9 },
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
  overview: { padding: 14, gap: 12 },
  card: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 13,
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
