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
async function enable(api: Messaging) {
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync("field-messages", {
      name: "Messages",
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  const result = await Notifications.requestPermissionsAsync();
  if (!result.granted) throw Error("PERMISSION");
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw Error("UNAVAILABLE");
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId,
  });
  const old = await registration();
  if (old && old.uid !== api.uid) throw Error("ACCOUNT");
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
    let alive = true,
      reading = false,
      reloadPending = false;
    async function load() {
      if (reading || AppState.currentState !== "active") return;
      reading = true;
      try {
        const data = await api.alerts();
        if (alive && !reloadPending) {
          const ids = data.map((a) => a.id);
          const fresh = ids.filter((id) => !acknowledged.has(id));
          if (fresh.length && AppState.currentState === "active")
            void api
              .delivered(fresh)
              .then(() => {
                if (alive) acknowledged = new Set(ids);
              })
              .catch(() => {});
          set(data);
          newest.current.onAlerts(data);
          fail(false);
          loaded(true);
        }
      } catch {
        if (alive) {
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
    void load();
    void serialize(async () => {
      const s = await registration();
      if (!alive || s?.uid !== api.uid) return;
      if (s.pending) {
        await api.device(s.token, false);
        await SecureStore.deleteItemAsync(tokenKey);
        if (alive) enabled(false);
      } else if (s.business === api.businessId) {
        const permissions = await Notifications.getPermissionsAsync();
        if (alive)
          enabled(
            permissions.granted &&
              Date.now() - (s.registeredAt || 0) < 30 * 86400000,
          );
      }
    }).catch(() => {});
    const timer = setInterval(load, 20000);
    function tapped(response: Notifications.NotificationResponse | null) {
      const id = response?.notification.request.content.data?.fieldAlert;
      if (alive && typeof id === "string") {
        loaded(false);
        aim(id);
        if (reading) reloadPending = true;
        else void load();
      }
    }
    const event = Notifications.addNotificationReceivedListener(() => {
      // A push may arrive while the previous unread snapshot is in flight.
      if (reading) reloadPending = true;
      else void load();
    });
    const tap = Notifications.addNotificationResponseReceivedListener(tapped);
    void Notifications.getLastNotificationResponseAsync()
      .then(tapped)
      .catch(() => {});
    const state = AppState.addEventListener("change", (s) => {
      if (s === "active") void load();
    });
    return () => {
      alive = false;
      clearInterval(timer);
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
      enabled(!on);
    } catch (e) {
      Alert.alert(
        "Notification settings unchanged",
        e instanceof Error && e.message === "PERMISSION"
          ? "Allow notifications in phone settings. You can still check messages here."
          : "Could not update this device. Check your connection and try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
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
