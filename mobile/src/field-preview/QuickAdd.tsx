import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  ClipboardList,
  MessageSquare,
  Search,
  X,
} from "lucide-react-native";

type Props = {
  role: string;
  business: string;
  jobs: {
    id?: string;
    number: string;
    title?: string;
    property_address?: string | null;
  }[];
  onStaff?: () => void;
  onPick: (jobId: string, action: "Chat" | "Task") => void;
  onClose: () => void;
  onCreate: (
    title: string,
    address: string,
    date: string | null,
  ) => Promise<void>;
};
type Mode = "menu" | "Chat" | "Task" | "create";
const C = {
  navy: "#162339",
  blue: "#2459bd",
  red: "#c03924",
  muted: "#536780",
  line: "#dce5f0",
  light: "#f3f6fa",
};
const validDate = (value: string) =>
  !value ||
  (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value);
const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export default function QuickAdd({
  role,
  business,
  jobs,
  onPick,
  onStaff,
  onClose,
  onCreate,
}: Props) {
  const insets = useSafeAreaInsets();
  const [masked, mask] = useState(AppState.currentState !== "active");
  const manager = role === "owner" || role === "admin";
  const allowed = ["owner", "admin", "editor", "worker"].includes(role);
  const [mode, setMode] = useState<Mode>("menu"),
    [query, setQuery] = useState("");
  const [title, setTitle] = useState(""),
    [address, setAddress] = useState(""),
    [due, setDue] = useState("");
  const [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const lifecycle = AppState.addEventListener("change", (state) =>
      mask(state !== "active"),
    );
    return () => {
      lifecycle.remove();
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!allowed || (!manager && (mode === "create" || mode === "Task"))) {
      setMode("menu");
      setReview(false);
    }
  }, [allowed, manager, mode]);
  const visible = jobs
    .filter((job): job is Props["jobs"][number] & { id: string } => !!job.id)
    .filter((job) =>
      [job.number, job.title, job.property_address].some((value) =>
        value?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    );
  const canCreate = manager && !!title.trim() && validDate(due) && !busy;
  function close() {
    if (!lock.current) onClose();
  }
  function navigate(next: Mode) {
    if (!lock.current) {
      setMode(next);
      setQuery("");
      setError("");
      setReview(false);
    }
  }
  async function save() {
    if (
      AppState.currentState !== "active" ||
      masked ||
      lock.current ||
      !canCreate ||
      !review
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await onCreate(title.trim(), address.trim(), due || null);
      if (alive.current) onClose();
    } catch {
      if (alive.current)
        setError(
          "The save could not be confirmed. Your draft is kept here. Check the job list before retrying to avoid creating a duplicate.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const heading =
    mode === "menu"
      ? "New"
      : mode === "create"
        ? "New job chat"
        : mode === "Task"
          ? "Assign a task"
          : "Job update";
  const button = (
    label: string,
    press: () => void,
    primary = false,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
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
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={close}
      statusBarTranslucent
    >
      {masked ? (
        <View
          accessibilityViewIsModal
          style={{ flex: 1, backgroundColor: C.navy }}
        />
      ) : (
        <KeyboardAvoidingView
          style={s.overlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            accessibilityLabel="Dismiss New menu"
            accessibilityRole="button"
            disabled={busy}
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
          <View
            accessibilityViewIsModal
            style={[
              s.sheet,
              {
                paddingBottom: Math.max(insets.bottom, 12),
                marginTop: insets.top + 12,
              },
            ]}
          >
            <View style={s.handle} />
            <View style={s.header}>
              {mode !== "menu" && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to New menu"
                  disabled={busy}
                  onPress={() => navigate("menu")}
                  style={s.iconButton}
                >
                  <ArrowLeft size={21} color={C.navy} />
                </Pressable>
              )}
              <View style={s.headingCopy}>
                <Text accessibilityRole="header" style={s.heading}>
                  {heading}
                </Text>
                <Text style={s.business}>{business}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close New menu"
                disabled={busy}
                onPress={close}
                style={[s.iconButton, busy && s.disabled]}
              >
                <X size={22} color={C.muted} />
              </Pressable>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              style={s.scroll}
              contentContainerStyle={s.content}
            >
              {!allowed ? (
                <Text style={s.explanation}>
                  Your role has read-only access. Creating jobs, updates and
                  tasks is unavailable.
                </Text>
              ) : (
                <>
                  {mode === "menu" && (
                    <>
                      <Text style={s.explanation}>
                        Start a job conversation or add to an existing job.
                      </Text>
                      {onStaff && (
                        <Action
                          label="Staff chat"
                          hint="Direct or group conversation with your team."
                          icon={<MessageSquare size={23} color={C.blue} />}
                          onPress={onStaff}
                        />
                      )}
                      {manager && (
                        <Action
                          label="New job chat"
                          hint="Create a draft work order, then open its updates."
                          icon={<BriefcaseBusiness size={23} color={C.blue} />}
                          onPress={() => navigate("create")}
                        />
                      )}
                      <Action
                        label="Job update"
                        hint="Choose an existing job and write a company-visible update."
                        icon={<MessageSquare size={23} color={C.blue} />}
                        onPress={() => navigate("Chat")}
                      />
                      {manager && (
                        <Action
                          label="Assign a task"
                          hint="Choose a job, then set the task and assignee."
                          icon={<ClipboardList size={23} color={C.blue} />}
                          onPress={() => navigate("Task")}
                        />
                      )}
                      {!manager && (
                        <Text style={s.hint}>
                          New work orders and task assignments are managed by
                          owners and admins.
                        </Text>
                      )}
                    </>
                  )}
                  {(mode === "Chat" || mode === "Task") && (
                    <>
                      <Text style={s.explanation}>
                        {mode === "Chat"
                          ? "Select the job for your update. Updates are visible across the company."
                          : "Select the job for this task. You’ll enter its details next."}
                      </Text>
                      <Text style={s.label}>Find a job</Text>
                      <View style={s.search}>
                        <Search size={18} color={C.muted} />
                        <TextInput
                          accessibilityLabel="Search existing jobs"
                          placeholder="Number, title or address"
                          placeholderTextColor={C.muted}
                          value={query}
                          onChangeText={setQuery}
                          autoCorrect={false}
                          style={s.searchInput}
                        />
                      </View>
                      <Text style={s.hint}>
                        {visible.length} {visible.length === 1 ? "job" : "jobs"}{" "}
                        available
                      </Text>
                      {visible.map((job) => (
                        <Pressable
                          key={job.id}
                          accessibilityRole="button"
                          accessibilityLabel={`${mode === "Task" ? "Assign task to" : "Write update for"} job ${job.number}`}
                          onPress={() => {
                            if (!lock.current) {
                              lock.current = true;
                              try {
                                onPick(job.id, mode);
                              } catch {
                                setError("Could not open that job. Try again.");
                              } finally {
                                lock.current = false;
                              }
                            }
                          }}
                          style={({ pressed }) => [s.job, pressed && s.pressed]}
                        >
                          <View style={s.jobCopy}>
                            <Text style={s.jobNumber}>{job.number}</Text>
                            {!!job.title && (
                              <Text style={s.jobTitle}>{job.title}</Text>
                            )}
                            {!!job.property_address && (
                              <Text style={s.hint}>{job.property_address}</Text>
                            )}
                          </View>
                          <ChevronRight size={20} color={C.blue} />
                        </Pressable>
                      ))}
                      {!visible.length && (
                        <View style={s.empty}>
                          <Search size={27} color={C.muted} />
                          <Text style={s.explanation}>
                            {query.trim()
                              ? "No jobs match this search."
                              : "No accessible jobs are available. Refresh your job list and try again."}
                          </Text>
                        </View>
                      )}
                    </>
                  )}
                  {mode === "create" && manager && (
                    <>
                      <View style={s.notice}>
                        <Text style={s.noticeTitle}>
                          This creates a real draft work order
                        </Text>
                        <Text style={s.explanation}>
                          The draft will be saved to {business} with a separate
                          mobile reference. It will appear in the business job
                          list.
                        </Text>
                      </View>
                      {review ? (
                        <View style={s.review}>
                          <Text style={s.label}>Job title</Text>
                          <Text style={s.reviewValue}>{title.trim()}</Text>
                          <Text style={s.label}>Site address</Text>
                          <Text style={s.reviewValue}>
                            {address.trim() || "Not provided"}
                          </Text>
                          <Text style={s.label}>Scheduled date</Text>
                          <Text style={s.reviewValue}>
                            {due || "Not scheduled"}
                          </Text>
                          <Text style={s.label}>Status</Text>
                          <Text style={s.reviewValue}>Draft</Text>
                          {busy && (
                            <View style={s.saving}>
                              <ActivityIndicator color={C.blue} />
                              <Text
                                accessibilityLiveRegion="polite"
                                style={s.explanation}
                              >
                                Saving draft work order…
                              </Text>
                            </View>
                          )}
                          {button(
                            busy ? "Saving draft…" : "Save draft work order",
                            () => void save(),
                            true,
                            !canCreate,
                          )}
                          {button(
                            "Edit draft details",
                            () => setReview(false),
                            false,
                            busy,
                          )}
                        </View>
                      ) : (
                        <>
                          <Text style={s.label}>Job title · Required</Text>
                          <TextInput
                            accessibilityLabel="New job title"
                            placeholder="Describe the work"
                            placeholderTextColor={C.muted}
                            value={title}
                            onChangeText={setTitle}
                            maxLength={160}
                            style={s.input}
                          />
                          <Text style={s.label}>Site address · Optional</Text>
                          <TextInput
                            accessibilityLabel="New job site address"
                            placeholder="Street address"
                            placeholderTextColor={C.muted}
                            value={address}
                            onChangeText={setAddress}
                            maxLength={300}
                            multiline
                            style={s.input}
                          />
                          <Text style={s.label}>Scheduled date · Optional</Text>
                          <View style={s.presets}>
                            {[
                              ["Unscheduled", ""],
                              ["Today", day(0)],
                              ["Tomorrow", day(1)],
                            ].map(([label, value]) => (
                              <Pressable
                                key={label}
                                accessibilityRole="button"
                                accessibilityLabel={label}
                                accessibilityState={{ selected: due === value }}
                                onPress={() => setDue(value)}
                                style={[
                                  s.preset,
                                  due === value && s.presetSelected,
                                ]}
                              >
                                {due === value && (
                                  <Check size={14} color={C.blue} />
                                )}
                                <Text style={s.presetText}>{label}</Text>
                              </Pressable>
                            ))}
                          </View>
                          <TextInput
                            accessibilityLabel="New job scheduled date YYYY-MM-DD"
                            placeholder="YYYY-MM-DD"
                            placeholderTextColor={C.muted}
                            value={due}
                            onChangeText={setDue}
                            maxLength={10}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={s.input}
                          />
                          {!validDate(due) && (
                            <Text accessibilityRole="alert" style={s.error}>
                              Enter a valid date as YYYY-MM-DD, or choose
                              Unscheduled.
                            </Text>
                          )}
                          {button(
                            "Review draft work order",
                            () => setReview(true),
                            true,
                            !canCreate,
                          )}
                        </>
                      )}
                    </>
                  )}
                </>
              )}
              {!!error && (
                <Text accessibilityRole="alert" style={s.error}>
                  {error}
                </Text>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      )}
    </Modal>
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
      <View style={s.actionIcon}>{icon}</View>
      <View style={s.jobCopy}>
        <Text style={s.actionTitle}>{label}</Text>
        <Text style={s.hint}>{hint}</Text>
      </View>
      <ChevronRight size={19} color={C.blue} />
    </Pressable>
  );
}
const s = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(12,23,41,0.48)",
  },
  sheet: {
    maxHeight: "92%",
    backgroundColor: "#fff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
  },
  handle: {
    width: 35,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#cad5e3",
    alignSelf: "center",
    marginTop: 10,
    marginBottom: 5,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingBottom: 13,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  headingCopy: { flex: 1, minWidth: 0, paddingLeft: 4 },
  heading: { fontSize: 23, fontWeight: "700", color: C.navy },
  business: { fontSize: 12, color: C.muted, marginTop: 3 },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  scroll: { flexShrink: 1 },
  content: { padding: 18, gap: 12 },
  explanation: { fontSize: 13, lineHeight: 20, color: C.muted },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: C.line,
    minHeight: 82,
  },
  actionIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: "#eaf1ff",
    justifyContent: "center",
    alignItems: "center",
  },
  actionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: C.navy,
    marginBottom: 4,
  },
  jobCopy: { flex: 1, minWidth: 0 },
  label: { fontSize: 12, fontWeight: "700", color: C.navy, marginTop: 5 },
  input: {
    fontSize: 16,
    color: C.navy,
    borderWidth: 1,
    borderColor: "#c7d4e5",
    borderRadius: 10,
    backgroundColor: C.light,
    minHeight: 46,
    padding: 12,
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#c7d4e5",
    borderRadius: 11,
    paddingHorizontal: 11,
    backgroundColor: C.light,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    paddingVertical: 12,
    color: C.navy,
  },
  job: {
    minHeight: 68,
    padding: 13,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  jobNumber: {
    fontSize: 12,
    color: C.blue,
    fontWeight: "700",
    marginBottom: 3,
  },
  jobTitle: { fontSize: 15, fontWeight: "600", color: C.navy, marginBottom: 3 },
  empty: { paddingVertical: 24, alignItems: "center", gap: 10 },
  notice: {
    borderLeftWidth: 3,
    borderColor: C.red,
    padding: 12,
    borderRadius: 8,
    backgroundColor: C.light,
    gap: 5,
  },
  noticeTitle: { fontSize: 13, fontWeight: "700", color: C.navy },
  presets: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  preset: {
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  presetSelected: { borderColor: C.blue, backgroundColor: "#eaf1ff" },
  presetText: { fontSize: 12, color: C.blue, fontWeight: "600" },
  button: {
    minHeight: 48,
    padding: 12,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: C.light,
    borderRadius: 11,
  },
  primary: { backgroundColor: C.blue },
  buttonText: { fontSize: 14, fontWeight: "600", color: C.blue },
  white: { color: "#fff" },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  review: { gap: 9 },
  reviewValue: { fontSize: 15, lineHeight: 22, color: C.navy },
  saving: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingVertical: 8,
  },
  error: { fontSize: 13, lineHeight: 20, color: C.red },
});
