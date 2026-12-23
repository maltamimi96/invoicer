import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  Text,
  View,
} from "react-native";
import type {
  BridgeProps,
  Choice,
  Message,
} from "../../field-preview/messaging";
import RichThread from "./RichThread";

export default function ThreadBridge(props: BridgeProps) {
  const { target, context, extra, revocation, messages, refresh, openJob } =
    props;
  const { api, focus } = context;
  const [details, set] = useState<Map<string, Partial<Message>> | null>(null);
  const [failed, fail] = useState("");
  const [version, bump] = useState(0);
  const serial = useRef(0);
  const latest = useRef(props);
  latest.current = props;
  const ids = messages.map((m) => m.id).join(",");
  useEffect(() => {
    const seq = ++serial.current;
    const visible = ids ? ids.split(",") : [];
    async function sync() {
      if (props.loading) return;
      try {
        const result = await api.details(target, visible);
        if (seq !== serial.current) return;
        set(new Map(result.map((row) => [row.id, row])));
        fail("");
        if (visible.length && AppState.currentState === "active") {
          const alerted = await api.read(target, visible).then(
            () => true,
            () => false,
          );
          if (alerted && seq === serial.current)
            latest.current.context.onRead(visible);
        }
      } catch (e) {
        if (seq !== serial.current) return;
        if (e instanceof Error && e.message === "ACCESS") {
          set(null);
          latest.current.revocation();
          return;
        }
        fail(
          e instanceof Error && e.message === "UNAVAILABLE"
            ? "Messaging is not enabled on this server."
            : "Couldn’t refresh message details. Retry before sending.",
        );
      }
    }
    void sync();
    return () => {
      serial.current++;
    };
  }, [api, target.kind, target.id, ids, version, props.loading]);
  async function run<T>(fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Error && e.message === "ACCESS") void refresh();
      throw e;
    }
  }
  const choices = [...context.choices, ...extra].filter(
    (a, i, arr) =>
      arr.findIndex((b) => b.kind === a.kind && b.id === a.id) === i,
  );
  function openRef(c: Choice) {
    if (c.kind === "person") {
      Alert.alert(c.label, c.hint);
      return;
    }
    if (c.kind === "task" || c.kind === "material") {
      Alert.alert(c.label, c.hint, [
        { text: "Close" },
        {
          text: c.kind === "task" ? "Open tasks" : "Open materials",
          onPress: () => openJob?.(c.kind === "task" ? "Tasks" : "Materials"),
        },
      ]);
      return;
    }
    if (c.kind === target.kind && c.id === target.id) {
      if (c.kind === "job") openJob?.("Overview");
      else Alert.alert(c.label, "You’re in this conversation.");
      return;
    }
    context.navigate({ kind: c.kind, id: c.id });
  }
  const count = messages.length;
  const focused =
    focus?.target.kind === target.kind && focus.target.id === target.id
      ? focus.id
      : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: "#f5f7fa" }}>
      <Text
        style={{
          fontSize: 11,
          color: "#506783",
          textAlign: "center",
          paddingVertical: 5,
        }}
      >
        {target.kind === "job"
          ? "Company-visible job updates"
          : "Participants only"}
        {count === 100 ? " · Latest 100" : ""}
      </Text>
      {focused && count === 100 && !messages.some((m) => m.id === focused) && (
        <Text style={{ color: "#754521", padding: 8 }}>
          That message is outside the latest 100 messages.
        </Text>
      )}
      {!!failed && (
        <Pressable
          accessibilityRole="button"
          onPress={() => bump((n) => n + 1)}
          style={{ padding: 14, backgroundColor: "#fff1ee" }}
        >
          <Text style={{ color: "#a82a19" }}>{failed} Tap to retry.</Text>
        </Pressable>
      )}
      {details ? (
        <RichThread
          target={target}
          messages={messages.map((m) => ({ ...m, ...details.get(m.id) }))}
          writable={props.writable}
          disabled={props.disabled || !!failed}
          loading={props.loading}
          destinations={context.destinations.filter(
            (t) => t.kind !== target.kind || t.id !== target.id,
          )}
          choices={choices}
          focusId={focused}
          requestId={api.requestId}
          refresh={refresh}
          onDraft={props.onDraft}
          send={async (d, key) => {
            await run(() => api.send(target, d, key));
            await refresh();
          }}
          react={async (id, emoji) => {
            await run(() => api.react(target, id, emoji));
            bump((n) => n + 1);
          }}
          forward={(msg, to, key) =>
            run(() => api.forward(target, msg, to, key))
          }
          download={(file) => run(() => api.download(target, file))}
          openRef={openRef}
          createTask={props.createTask}
          openJob={openJob}
        />
      ) : (
        !failed && (
          <ActivityIndicator style={{ marginTop: 30 }} color="#1749c7" />
        )
      )}
    </View>
  );
}
