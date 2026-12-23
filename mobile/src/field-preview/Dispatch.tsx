import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  Check,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Users,
} from "lucide-react-native";
import type { RoomAPI } from "../../field-preview/room";
import { PrivateSheet } from "./ScreenSafety";
import {
  dispatchLabels,
  dispatchManager,
  dispatchSaveError,
  dispatchTransitionError,
  dispatchTransitions,
  type DispatchSnapshot,
  type DispatchStatus,
} from "./dispatchRules";
type Props = {
  api: NonNullable<RoomAPI["dispatch"]>;
  jobId: string;
  role: string;
  onChanged: () => void;
  onDenied: () => void;
};
type Pending = {
  action: "save" | "status";
  payload: Record<string, unknown>;
  title: string;
  summary: string;
};
const actionLabels: Record<DispatchStatus, string> = {
  draft: "Return to draft",
  assigned: "Assign job",
  in_progress: "Start work",
  submitted: "Submit for review",
  reviewed: "Mark reviewed",
  completed: "Complete job",
  cancelled: "Cancel job",
};
function Button({
  label,
  onPress,
  disabled = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.button, danger && s.danger, disabled && s.disabled]}
    >
      <Text style={[s.buttonText, danger && s.dangerText]}>{label}</Text>
    </Pressable>
  );
}
export default function Dispatch(props: Props) {
  return <Panel key={`${props.jobId}:${props.role}`} {...props} />;
}
function Panel({ api, jobId, role, onChanged, onDenied }: Props) {
  const [data, setData] = useState<DispatchSnapshot | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [stale, setStale] = useState(false),
    [unavailable, setUnavailable] = useState(false),
    [open, setOpen] = useState(false);
  const [address, setAddress] = useState(""),
    [date, setDate] = useState(""),
    [ids, setIds] = useState<string[]>([]),
    [pending, setPending] = useState<Pending | null>(null),
    [review, setReview] = useState(false);
  const alive = useRef(true),
    lock = useRef(false),
    latest = useRef({ api, onChanged, onDenied });
  latest.current = { api, onChanged, onDenied };
  function apply(next: DispatchSnapshot) {
    setData(next);
    setAddress(next.property_address || "");
    setDate(next.scheduled_date || "");
    setIds(next.crew.filter((p) => p.assigned).map((p) => p.id));
    setStale(false);
    setUnavailable(false);
    setError("");
  }
  function fail(e: unknown) {
    const code = e instanceof Error ? e.message : "";
    if (code === "ACCESS") {
      setData(null);
      setAddress("");
      setDate("");
      setIds([]);
      setPending(null);
      setReview(false);
      setOpen(false);
      setNotice("");
      setStale(true);
      setError("Job access is no longer available.");
      latest.current.onDenied();
      return;
    }
    setStale(true);
    setPending(null);
    setReview(false);
    if (code === "UNAVAILABLE") {
      setUnavailable(true);
      setError("Dispatch is not available on this server yet.");
    } else if (code === "CONFLICT")
      setError(
        "This job changed elsewhere. Refresh the latest version, then review your changes again.",
      );
    else
      setError(
        "Could not confirm the latest job state. Refresh before making another change.",
      );
  }
  async function load() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const next = await latest.current.api(jobId, "load", {});
      if (!alive.current) return;
      if (next === true) throw Error("INVALID");
      apply(next);
    } catch (e) {
      if (alive.current) fail(e);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [jobId]);
  const blocked = busy || stale || unavailable || !!pending,
    manager = dispatchManager(role),
    closed = !!data && ["completed", "cancelled"].includes(data.status);
  const formError = data
    ? dispatchSaveError(data, role, address, date, ids)
    : null;
  function askStatus(next: DispatchStatus) {
    if (!data || blocked) return;
    const problem = dispatchTransitionError(data, role, next);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setNotice("");
    setPending({
      action: "status",
      payload: { updated_at: data.updated_at, status: next },
      title:
        next === "draft"
          ? "Clear crew and return to draft?"
          : next === "cancelled"
            ? "Cancel this job?"
            : `${actionLabels[next]}?`,
      summary:
        next === "draft"
          ? "All crew assignments will be removed. The address and scheduled date stay on the draft."
          : next === "cancelled"
            ? "This closes the job. It cannot be reopened through dispatch. Existing crew assignments remain recorded."
            : `Change this job from ${dispatchLabels[data.status].toLowerCase()} to ${dispatchLabels[next].toLowerCase()}.`,
    });
    setReview(true);
  }
  function askSave() {
    if (!data || blocked || formError) return;
    setError("");
    setNotice("");
    setPending({
      action: "save",
      payload: {
        updated_at: data.updated_at,
        property_address: address.trim() || null,
        scheduled_date: date || null,
        profile_ids: ids,
      },
      title: "Save schedule and crew?",
      summary: `${address.trim() || "No address"}\n${date || "No scheduled date"}\n${
        ids.length
          ? data.crew
              .filter((p) => ids.includes(p.id))
              .map((p) => p.name)
              .join(", ")
          : "No assigned crew"
      }${data.status === "draft" && ids.length ? "\nThis draft will become assigned." : ""}`,
    });
    setReview(true);
  }
  async function confirm() {
    if (!pending || lock.current || AppState.currentState !== "active") return;
    lock.current = true;
    setBusy(true);
    setError("");
    const request = pending;
    try {
      const result = await latest.current.api(
        jobId,
        request.action,
        request.payload,
      );
      if (!alive.current) return;
      setPending(null);
      setReview(false);
      setOpen(false);
      setNotice("Job updated.");
      try {
        latest.current.onChanged();
      } catch {}
      if (result !== true) apply(result);
      else {
        const refreshed = await latest.current.api(jobId, "load", {});
        if (!alive.current) return;
        if (refreshed === true) throw Error("INVALID");
        apply(refreshed);
      }
    } catch (e) {
      if (alive.current) fail(e);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  if (!data)
    return (
      <View style={s.card}>
        {busy ? (
          <ActivityIndicator color="#2459bd" />
        ) : (
          <>
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
            <Button label="Refresh dispatch" onPress={() => void load()} />
          </>
        )}
      </View>
    );
  const assigned = data.crew.filter((p) => p.assigned);
  return (
    <View style={s.card}>
      <View style={s.header}>
        <View style={s.grow}>
          <Text style={s.heading}>Job status</Text>
          <Text style={s.status}>
            {dispatchLabels[data.status] || data.status}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh dispatch"
          disabled={busy}
          onPress={() => void load()}
          style={s.icon}
        >
          <RefreshCw size={19} color="#2459bd" />
        </Pressable>
      </View>
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.success}>
          {notice}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <Text style={s.hint}>
        {data.scheduled_date
          ? `Scheduled ${data.scheduled_date}`
          : "Not scheduled"}
        {manager ? ` · ${assigned.length} crew assigned` : ""}
      </Text>
      <View style={s.actions}>
        {dispatchTransitions(role, data.status).map((next) => (
          <Button
            key={next}
            label={
              next === "in_progress" &&
              ["submitted", "reviewed"].includes(data.status)
                ? "Return to work"
                : actionLabels[next]
            }
            disabled={blocked}
            danger={next === "cancelled"}
            onPress={() => askStatus(next)}
          />
        ))}
      </View>
      {manager && !closed && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit schedule and crew"
            accessibilityState={{ expanded: open, disabled: blocked }}
            disabled={blocked}
            onPress={() => setOpen(!open)}
            style={s.edit}
          >
            <Users size={18} color="#2459bd" />
            <Text style={[s.buttonText, s.grow]}>Edit schedule and crew</Text>
            {open ? (
              <ChevronUp size={18} color="#536780" />
            ) : (
              <ChevronDown size={18} color="#536780" />
            )}
          </Pressable>
          {open && (
            <View style={s.form}>
              <Text style={s.label}>Site address</Text>
              <TextInput
                accessibilityLabel="Dispatch site address"
                value={address}
                onChangeText={setAddress}
                editable={!blocked}
                maxLength={500}
                multiline
                style={s.input}
              />
              <Text style={s.label}>Scheduled date (YYYY-MM-DD)</Text>
              <TextInput
                accessibilityLabel="Dispatch scheduled date"
                value={date}
                onChangeText={setDate}
                editable={!blocked}
                maxLength={10}
                autoCapitalize="none"
                placeholder="YYYY-MM-DD"
                placeholderTextColor="#667a96"
                style={s.input}
              />
              <Text style={s.label}>Assigned crew</Text>
              {!data.crew.length && (
                <Text style={s.hint}>
                  No eligible active crew members are available.
                </Text>
              )}
              {data.crew.map((person) => (
                <Pressable
                  key={person.id}
                  accessibilityRole="checkbox"
                  accessibilityLabel={person.name}
                  accessibilityState={{
                    checked: ids.includes(person.id),
                    disabled: blocked,
                  }}
                  disabled={blocked}
                  onPress={() =>
                    setIds((prev) =>
                      prev.includes(person.id)
                        ? prev.filter((id) => id !== person.id)
                        : [...prev, person.id],
                    )
                  }
                  style={s.crew}
                >
                  <View
                    style={[s.checkbox, ids.includes(person.id) && s.selected]}
                  >
                    {ids.includes(person.id) && (
                      <Check size={16} color="#fff" />
                    )}
                  </View>
                  <Text style={s.name}>{person.name}</Text>
                </Pressable>
              ))}
              {data.status !== "draft" && (
                <Text style={s.hint}>
                  To clear all crew, return this job to draft first.
                </Text>
              )}
              {!!formError && <Text style={s.error}>{formError}</Text>}
              <Button
                label="Review dispatch changes"
                disabled={blocked || !!formError}
                onPress={askSave}
              />
            </View>
          )}
        </>
      )}
      {role === "worker" && data.status === "submitted" && (
        <Text style={s.hint}>Submitted for manager review.</Text>
      )}
      <PrivateSheet
        visible={review && !!pending}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!busy) {
            setPending(null);
            setReview(false);
          }
        }}
      >
        <View style={s.scrim}>
          <ScrollView style={s.sheet} contentContainerStyle={s.sheetContent}>
            <Text style={s.heading}>{pending?.title}</Text>
            <Text style={s.detail}>{pending?.summary}</Text>
            <Button
              label={busy ? "Saving…" : "Confirm dispatch change"}
              disabled={busy}
              danger={pending?.payload.status === "cancelled"}
              onPress={() => void confirm()}
            />
            <Button
              label="Keep editing"
              disabled={busy}
              onPress={() => {
                setPending(null);
                setReview(false);
              }}
            />
          </ScrollView>
        </View>
      </PrivateSheet>
    </View>
  );
}
const s = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#dce5f0",
    padding: 14,
    gap: 10,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1 },
  heading: { fontSize: 16, fontWeight: "700", color: "#162339" },
  status: { fontSize: 13, color: "#2459bd", fontWeight: "600", marginTop: 4 },
  hint: { fontSize: 12, lineHeight: 18, color: "#536780" },
  detail: { fontSize: 14, lineHeight: 22, color: "#334a68" },
  error: { fontSize: 13, lineHeight: 19, color: "#a32915" },
  success: { fontSize: 13, color: "#216448" },
  icon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  button: {
    minHeight: 44,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 10,
    backgroundColor: "#edf3ff",
    justifyContent: "center",
    alignItems: "center",
  },
  buttonText: { fontSize: 12, fontWeight: "600", color: "#2459bd" },
  disabled: { opacity: 0.45 },
  danger: { backgroundColor: "#fff0eb" },
  dangerText: { color: "#a32915" },
  edit: {
    minHeight: 44,
    flexDirection: "row",
    gap: 9,
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#e4eaf2",
    paddingTop: 5,
  },
  form: { gap: 9 },
  label: { fontSize: 12, fontWeight: "600", color: "#536780" },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#c4d3e6",
    borderRadius: 9,
    padding: 11,
    fontSize: 16,
    color: "#162339",
    backgroundColor: "#f8faff",
  },
  crew: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 },
  checkbox: {
    height: 23,
    width: 23,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#91a6c5",
    alignItems: "center",
    justifyContent: "center",
  },
  selected: { backgroundColor: "#2459bd", borderColor: "#2459bd" },
  name: { fontSize: 14, color: "#162339", flex: 1 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0c182b66" },
  sheet: {
    maxHeight: "88%",
    flexGrow: 0,
    backgroundColor: "#fff",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  sheetContent: { padding: 22, paddingBottom: 34, gap: 16 },
});
