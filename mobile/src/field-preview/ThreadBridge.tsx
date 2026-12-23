import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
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
  const [info, setInfo] = useState<Choice | null>(null);
  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setInfo(null), 3500);
    return () => clearTimeout(t);
  }, [info]);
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
      setInfo(c);
      return;
    }
    if (c.kind === "task" || c.kind === "material") {
      if (openJob) openJob(c.kind === "task" ? "Tasks" : "Materials");
      else setInfo(c);
      return;
    }
    if (c.kind === target.kind && c.id === target.id) {
      if (c.kind === "job") openJob?.("Overview");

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
      {info && (
        <Pressable onPress={() => setInfo(null)}>
          <Text style={{ textAlign: "center", padding: 7, color: "#162339" }}>
            {info.label} · {info.hint}
          </Text>
        </Pressable>
      )}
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
          status={(request) => api.status(target, request)}
          lostAccess={props.revocation}
          markVisible={async (ids) => {
            await api.read(target, ids);
            if (
              latest.current.target.id === target.id &&
              latest.current.target.kind === target.kind
            )
              context.onRead(ids);
          }}
          scope={api.uid + "." + api.businessId}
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
          prepareOrder={props.prepareOrder}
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
