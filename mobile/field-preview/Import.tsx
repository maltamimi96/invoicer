import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import App from "../src/field-preview/App";
import release from "../src/field-preview/version.json";

type Snapshot = React.ComponentProps<typeof App>["snapshot"];
export default function Import({
  parse,
  readJobs,
}: {
  parse: (raw: string) => Snapshot;
  readJobs: (key: string) => Promise<Snapshot>;
}) {
  const [data, set] = useState<Snapshot | null>(null);
  const [raw, change] = useState("");
  const [error, warn] = useState(false);
  const [online, mode] = useState(true);
  const [busy, loading] = useState(false);
  const session = React.useRef("");
  async function sync() {
    if (busy) return;
    loading(true);
    warn(false);
    try {
      const key = session.current || raw.trim();
      const result = await readJobs(key);
      session.current = key;
      change("");
      set(result);
    } catch {
      warn(true);
    } finally {
      loading(false);
    }
  }
  if (data)
    return (
      <App
        snapshot={data}
        busy={busy}
        failed={error}
        refresh={online ? sync : undefined}
        close={() => {
          session.current = "";
          change("");
          warn(false);
          set(null);
        }}
      />
    );
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: "#162339" }}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 22, gap: 18 }}
          >
            <Text style={{ fontSize: 16, fontWeight: "700", color: "white" }}>
              Kirei HQ · Field test {release.version}
            </Text>
            <Text style={{ fontSize: 30, fontWeight: "700", color: "white" }}>
              Open work orders
            </Text>
            <Text style={{ fontSize: 16, lineHeight: 24, color: "#dee9ff" }}>
              {online
                ? "Use a Kirei business key with work_orders:read only. The key stays in memory. Open More to refresh the latest 200 jobs or disconnect."
                : "Paste your private work order snapshot."}{" "}
              Notes stay on this phone until the session closes.
            </Text>
            <View
              style={{
                backgroundColor: "white",
                borderRadius: 14,
                padding: 14,
              }}
            >
              <TextInput
                accessibilityLabel={
                  online ? "Read-only Kirei key" : "Work order snapshot"
                }
                secureTextEntry={online}
                editable={!busy}
                autoCorrect={false}
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                multiline={!online}
                style={{
                  height: online ? 48 : 130,
                  color: "#162339",
                  textAlignVertical: "top",
                  fontSize: 16,
                }}
                placeholderTextColor="#53657d"
                placeholder={online ? "Read-only key" : "Paste snapshot here"}
                maxLength={online ? 128 : 250000}
                value={raw}
                onChangeText={(v) => {
                  change(v);
                  warn(false);
                }}
              />
            </View>
            {error && (
              <Text accessibilityRole="alert" style={{ color: "white" }}>
                {online
                  ? "Couldn’t load jobs. Check your connection and work order read permission."
                  : "Couldn’t open this snapshot. Copy the complete file and try again."}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={busy || !raw.trim()}
              onPress={() => {
                if (online) {
                  void sync();
                  return;
                }
                try {
                  set(parse(raw));
                  change("");
                } catch {
                  warn(true);
                }
              }}
              style={{
                backgroundColor: raw.trim() ? "#1657d5" : "#374b69",
                borderRadius: 14,
                padding: 16,
                alignItems: "center",
              }}
            >
              <Text style={{ color: "white", fontSize: 17, fontWeight: "700" }}>
                {busy ? "Opening…" : "Open work orders"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              style={{ padding: 14, alignItems: "center" }}
              onPress={() => {
                mode(!online);
                change("");
                warn(false);
              }}
            >
              <Text style={{ color: "white", fontSize: 16 }}>
                {online ? "Open an offline snapshot" : "Connect to Kirei"}
              </Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
