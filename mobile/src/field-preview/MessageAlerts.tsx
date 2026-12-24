import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  View,
  Pressable,
  Text,
  ScrollView,
  Platform,
  StyleSheet,
  Alert,
  Linking,
} from "react-native";
import { ChevronRight, X } from "lucide-react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import { PrivateSheet } from "./ScreenSafety";
import type {
  AlertProps,
  ChatAlert,
  Messaging,
} from "../../field-preview/messaging";
import type { SupabaseClient } from "@supabase/supabase-js";
const tokenKey = "field.messaging.push.v1";
const navy = "#162339",
  blue = "#194ac3";
// The notifications panel can remount when moving from the inbox to a
// thread. Verification belongs to the signed-in workspace, not the panel.
const lastVerified = new WeakMap<Messaging, number>();
type Registration = {
  token: string;
  business: string;
  uid: string;
  pending?: boolean;
  registeredAt?: number;
};
async function registration(): Promise<Registration | null> {
  const saved = await SecureStore.getItemAsync(tokenKey);
  return saved ? JSON.parse(saved) : null;
}
// Sign-out, token replacement and recovery all own the same SecureStore key.
let changes = Promise.resolve();
function serialize(action: () => Promise<void>) {
  const done = changes.then(action);
  changes = done.catch(() => {});
  return done;
}
export function unregister(client?: SupabaseClient, uid?: string) {
  return serialize(() => revoke(client, uid));
}
async function revoke(client?: SupabaseClient, uid?: string) {
  const saved = await registration();
  if (!saved) return;
  await SecureStore.setItemAsync(
    tokenKey,
    JSON.stringify({ ...saved, pending: true }),
  );
  await Notifications.dismissAllNotificationsAsync().catch(() => {});
  if (!client || saved.uid !== uid) throw Error("LOCKED");
  const { error } = await client.rpc("field_push_device", {
    p_business_id: saved.business,
    p_token: saved.token,
    p_enabled: false,
  });
  if (error) throw Error("REQUEST");
  await SecureStore.deleteItemAsync(tokenKey);
}
// Native tokens can rotate while the app is open. Pass the token from
// the listener directly to Expo to avoid requesting it again recursively.
async function enable(
  api: Messaging,
  renewal?: {
    previous: Registration;
    native?: Notifications.DevicePushToken;
    current: () => boolean;
  },
) {
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync("field-messages", {
      name: "Messages",
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  if (!renewal) {
    const result = await Notifications.requestPermissionsAsync();
    if (!result.granted) throw Error("PERMISSION");
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw Error("UNAVAILABLE");
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId,
    devicePushToken: renewal?.native,
  });
  if (renewal && !renewal.current()) return;
  const old = await registration();
  if (old && old.uid !== api.uid) throw Error("ACCOUNT");
  if (renewal) {
    if (
      !old ||
      old.business !== api.businessId ||
      old.pending ||
      old.token !== renewal.previous.token ||
      !renewal.current()
    )
      return;
    if (old.token === token) {
      // Idempotent server refresh. A transient failure must not discard opt-in.
      await api.device(token, true);
      await SecureStore.setItemAsync(
        tokenKey,
        JSON.stringify({ ...old, registeredAt: Date.now() }),
      );
      return;
    }
  }
  if (old && old.token !== token) await api.device(old.token, false);
  // Retain cleanup information even when the server commits but we lose the response.
  await SecureStore.setItemAsync(
    tokenKey,
    JSON.stringify({
      token,
      uid: api.uid,
      business: api.businessId,
      pending: true,
    }),
  );
  await api.device(token, true);
  try {
    await SecureStore.setItemAsync(
      tokenKey,
      JSON.stringify({
        token,
        uid: api.uid,
        business: api.businessId,
        registeredAt: Date.now(),
      }),
    );
  } catch {
    await api.device(token, false);
    throw Error("REQUEST");
  }
}
export default function MessageAlerts(props: AlertProps) {
  const { api, readIds, hidden } = props;
  const [rows, set] = useState<ChatAlert[]>([]);
  const [visible, show] = useState(false),
    [failed, fail] = useState(false),
    [busy, wait] = useState(false),
    [on, enabled] = useState(false);
  const [registrationFailed, setRegistrationFailed] = useState(false);
  const [checked, setChecked] = useState(false);
  const [dismissed, dismiss] = useState(false);
  const [incoming, announce] = useState<ChatAlert | null>(null);
  const prior = useRef<Set<string> | null>(null);
  const receiptsSupported = useRef(true);
  useEffect(() => {
    if (!incoming) return;
    const t = setTimeout(() => announce(null), 3500);
    return () => clearTimeout(t);
  }, [incoming]);
  const [tick, reload] = useState(0);
  const [focus, aim] = useState<string | null>(null);
  const newest = useRef(props);
  newest.current = props;
  const [ready, loaded] = useState(false);
  useEffect(() => {
    if (props.openCount) {
      show(true);
      reload((n) => n + 1);
    }
  }, [props.openCount]);
  useEffect(() => {
    // A fetched envelope reached this signed-in app. Push-provider success
    // alone says nothing about a recipient device. Never advance Seen here.
    let acknowledged = new Set<string>();
    const foregroundPush = new Set<string>();
    let failures = 0;
    let alive = true,
      reading = false,
      reloadPending = false;
    async function load() {
      if (reading || AppState.currentState !== "active") return;
      reading = true;
      try {
        const data = await api.alerts();
        if (alive && AppState.currentState === "active" && !reloadPending) {
          failures = 0;
          const ids = data.map((a) => a.id);
          const fresh = ids.filter((id) => !acknowledged.has(id));
          if (
            fresh.length &&
            receiptsSupported.current &&
            AppState.currentState === "active"
          )
            void api
              .delivered(fresh)
              .then(() => {
                if (alive) acknowledged = new Set(ids);
              })
              .catch((error) => {
                if (
                  alive &&
                  error instanceof Error &&
                  error.message === "UNAVAILABLE"
                )
                  receiptsSupported.current = false;
              });
          const previous = prior.current;
          const next = data.find(
            (row) =>
              !previous?.has(row.id) &&
              !newest.current.readIds.has(row.message_id),
          );
          const open = newest.current.activeThread;
          if (
            next &&
            (previous || foregroundPush.has(next.id)) &&
            !newest.current.hidden &&
            (open?.kind !== next.kind || open.id !== next.thread_id)
          )
            announce(next);
          if (
            !previous ||
            previous.size !== ids.length ||
            ids.some((id) => !previous.has(id))
          ) {
            set(data);
            newest.current.onAlerts(data);
          }
          for (const id of ids) foregroundPush.delete(id);
          prior.current = new Set(ids);
          fail(false);
          loaded(true);
        }
      } catch {
        if (alive && AppState.currentState === "active") {
          failures++;
          prior.current = null;
          set([]);
          newest.current.onAlerts([]);
          fail(true);
        }
      } finally {
        reading = false;
        if (alive && reloadPending) {
          reloadPending = false;
          void load();
        }
      }
    }
    let unlisten: (() => void) | undefined;
    let wakeTimer: ReturnType<typeof setTimeout> | undefined;
    let online = false;
    function watch() {
      if (unlisten || AppState.currentState !== "active") return;
      unlisten = api.watch?.((signal) => {
        if (!alive || AppState.currentState !== "active") return;
        if (signal.event === "offline") {
          online = false;
          return;
        }
        if (signal.event === "ready") {
          receiptsSupported.current = true;
        } else if (signal.event === "message") {
          online = true;
        } else return;
        if (wakeTimer !== undefined) return;
        wakeTimer = setTimeout(() => {
          wakeTimer = undefined;
          if (reading) reloadPending = true;
          else void load();
        }, 50);
      });
    }
    function unwatch() {
      clearTimeout(wakeTimer);
      wakeTimer = undefined;
      unlisten?.();
      unlisten = undefined;
      online = false;
    }
    watch();
    void load();
    const registrationCheck = (native?: Notifications.DevicePushToken) =>
      serialize(async () => {
        const s = await registration();
        if (!alive) return;
        setRegistrationFailed(false);
        if (!s || s.uid !== api.uid) {
          enabled(false);
          return;
        }
        if (s.pending) {
          await api.device(s.token, false);
          await SecureStore.deleteItemAsync(tokenKey);
          if (alive) enabled(false);
        } else if (s.business !== api.businessId) {
          enabled(false);
        } else {
          const permissions = await Notifications.getPermissionsAsync();
          if (!alive) return;
          if (!permissions.granted) {
            lastVerified.delete(api);
            enabled(false);
            return;
          }
          // Only renew the saved account and business after explicit opt-in.
          // Reconcile with the server once per mount, daily and on rotation.
          if (
            native ||
            !lastVerified.has(api) ||
            Date.now() - (lastVerified.get(api) ?? 0) >= 86400000
          ) {
            await enable(api, { previous: s, native, current: () => alive });
            if (!alive) return;
            lastVerified.set(api, Date.now());
          }
          enabled(true);
        }
      })
        .catch(() => {
          if (!alive) return;
          lastVerified.delete(api);
          setRegistrationFailed(true);
          dismiss(false);
        })
        .finally(() => {
          if (alive) setChecked(true);
        });
    void registrationCheck();
    const rotation = Notifications.addPushTokenListener?.((native) => {
      if (alive) void registrationCheck(native);
    });
    const renewal = setInterval(() => {
      if (alive && AppState.currentState === "active") void registrationCheck();
    }, 6 * 3600000);
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const interval = online ? 15000 : newest.current.inbox ? 3500 : 10000;
      timer = setTimeout(
        async () => {
          await load();
          if (alive) schedule();
        },
        Math.min(30000, interval * 2 ** Math.min(3, failures)),
      );
    }
    schedule();
    function tapped(response: Notifications.NotificationResponse | null) {
      const id = response?.notification.request.content.data?.fieldAlert;
      if (alive && typeof id === "string") {
        loaded(false);
        aim(id);
        if (reading) reloadPending = true;
        else void load();
      }
    }
    const event = Notifications.addNotificationReceivedListener((note) => {
      const alertId = note?.request?.content?.data?.fieldAlert;
      if (
        typeof alertId === "string" &&
        !prior.current &&
        AppState.currentState === "active"
      ) {
        // A foreground push can beat the first inbox response. Only the
        // matching authenticated row may generate a banner.
        if (foregroundPush.size >= 32) foregroundPush.clear();
        foregroundPush.add(alertId);
      }
      // A push may arrive while the previous unread snapshot is in flight.
      if (reading) reloadPending = true;
      else void load();
    });
    const tap = Notifications.addNotificationResponseReceivedListener(tapped);
    void Notifications.getLastNotificationResponseAsync()
      .then(tapped)
      .catch(() => {});
    const state = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        watch();
        if (reading) reloadPending = true;
        else void load();
        void registrationCheck();
      } else {
        foregroundPush.clear();
        unwatch();
        announce(null);
      }
    });
    return () => {
      alive = false;
      unwatch();
      clearTimeout(timer);
      clearInterval(renewal);
      rotation?.remove();
      event.remove();
      tap.remove();
      state.remove();
    };
  }, [api, tick]);
  const alerts = rows.filter((a) => !readIds.has(a.message_id));
  function recipient(a: ChatAlert) {
    return props.destinations.find(
      (t) => t.kind === a.kind && t.id === a.thread_id,
    );
  }
  function visit(a: ChatAlert) {
    const target = recipient(a);
    if (!target) {
      Alert.alert(
        "Chat unavailable",
        "Refresh your chats to check your access.",
      );
      return;
    }
    show(false);
    props.open(target, a.message_id);
  }
  useEffect(() => {
    if (!ready || !focus || hidden || failed) return;
    const a = alerts.find((r) => r.id === focus);
    if (!a || !recipient(a)) return;
    aim(null);
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    visit(a);
  }, [ready, focus, hidden, failed, rows, props.destinations]);
  async function toggle() {
    if (busy) return;
    wait(true);
    try {
      await serialize(async () => {
        if (on) {
          const saved = await registration();
          if (saved?.uid === api.uid && saved.business === api.businessId) {
            await api.device(saved.token, false);
            await SecureStore.deleteItemAsync(tokenKey);
          }
        } else await enable(api);
      });
      if (on) lastVerified.delete(api);
      else lastVerified.set(api, Date.now());
      setRegistrationFailed(false);
      enabled(!on);
      dismiss(true);
    } catch (e) {
      if (e instanceof Error && e.message === "PERMISSION") {
        Alert.alert(
          "Phone alerts are off",
          "Allow notifications in Settings, then enable phone alerts in Kirei.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Open Settings",
              onPress: () => void Linking.openSettings().catch(() => {}),
            },
          ],
        );
        return;
      }
      Alert.alert(
        "Notification settings unchanged",
        "Could not update this device. Check your connection and try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {props.inbox &&
        checked &&
        (!on || registrationFailed) &&
        !dismissed &&
        !visible && (
          <View style={s.prompt}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => show(true)}
              style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
            >
              <Text
                style={{ color: "#92c4ff", fontWeight: "600", fontSize: 14 }}
              >
                {registrationFailed
                  ? "Check phone alert connection"
                  : "Enable phone alerts for this business"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss phone alert reminder"
              style={s.icon}
              onPress={() => dismiss(true)}
            >
              <X size={17} color="#b7c5d6" />
            </Pressable>
          </View>
        )}
      {incoming &&
        !visible &&
        !hidden &&
        !readIds.has(incoming.message_id) &&
        alerts.some((a) => a.id === incoming.id) &&
        (props.activeThread?.kind !== incoming.kind ||
          props.activeThread.id !== incoming.thread_id) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            style={s.banner}
            onPress={() => {
              announce(null);
              visit(incoming);
            }}
          >
            <Text
              numberOfLines={1}
              style={{ color: "white", fontWeight: "600" }}
            >
              {recipient(incoming)?.label || "Kirei"} · New message
            </Text>
          </Pressable>
        )}
      {visible && (
        <PrivateSheet
          transparent
          animationType="slide"
          visible
          onRequestClose={() => show(false)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "#08152677",
              justifyContent: "flex-end",
            }}
          >
            <Pressable
              style={StyleSheet.absoluteFillObject}
              onPress={() => show(false)}
              accessibilityLabel="Dismiss notifications"
            />
            <View style={s.sheet}>
              <View style={s.line}>
                <Text style={[s.title, { fontSize: 21, flex: 1 }]}>
                  Notifications
                </Text>
                <Pressable
                  style={s.icon}
                  onPress={() => show(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Close notifications"
                >
                  <X color={navy} />
                </Pressable>
              </View>
              <Text style={s.hint}>
                Phone alerts show no message text. Only one business receives
                phone alerts per installation.
              </Text>
              {registrationFailed && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => reload((n) => n + 1)}
                >
                  <Text style={s.hint}>
                    Couldn’t confirm phone alerts. Tap to retry.
                  </Text>
                </Pressable>
              )}
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                onPress={toggle}
                style={s.toggle}
              >
                <Text style={{ fontWeight: "700", color: blue }}>
                  {busy
                    ? "Updating…"
                    : on
                      ? "Turn off phone alerts"
                      : "Enable phone alerts"}
                </Text>
              </Pressable>
              <ScrollView keyboardShouldPersistTaps="handled">
                {failed ? (
                  <Pressable onPress={() => reload((n) => n + 1)}>
                    <Text style={s.hint}>
                      Notifications unavailable. Tap to retry.
                    </Text>
                  </Pressable>
                ) : !alerts.length ? (
                  <Text style={s.hint}>
                    {ready ? "No unread messages." : "Checking messages…"}
                  </Text>
                ) : (
                  alerts.map((a) => (
                    <Pressable
                      accessibilityRole="button"
                      style={s.line}
                      key={a.id}
                      onPress={() => visit(a)}
                    >
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text numberOfLines={1} style={s.title}>
                          {recipient(a)?.label || "Chat unavailable"}
                        </Text>
                        <Text style={s.hint}>
                          {a.event === "mention"
                            ? "Mentioned you"
                            : a.event === "reply"
                              ? "New reply"
                              : "New message"}{" "}
                          · {new Date(a.created_at).toLocaleString("en-AU")}
                        </Text>
                      </View>
                      <ChevronRight color={blue} size={18} />
                    </Pressable>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </PrivateSheet>
      )}
    </>
  );
}
const s = StyleSheet.create({
  prompt: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 17,
    paddingRight: 6,
    backgroundColor: "#132235",
  },
  banner: {
    position: "absolute",
    zIndex: 15,
    top: 64,
    left: 12,
    right: 12,
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: "#24344a",
    borderRadius: 18,
    elevation: 6,
  },
  icon: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  sheet: {
    backgroundColor: "white",
    paddingHorizontal: 20,
    paddingBottom: 44,
    maxHeight: "87%",
    borderTopLeftRadius: 23,
    borderTopRightRadius: 23,
  },
  title: { color: navy, fontSize: 16, fontWeight: "700" },
  line: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderColor: "#e3e8ef",
    paddingVertical: 13,
    gap: 10,
  },
  hint: { fontSize: 13, lineHeight: 19, color: "#536781", marginTop: 5 },
  toggle: {
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: "#edf3ff",
    marginVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
});
