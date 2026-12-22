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
}: {
  parse: (raw: string) => Snapshot;
}) {
  const [data, set] = useState<Snapshot | null>(null);
  const [raw, change] = useState("");
  const [error, warn] = useState(false);
  if (data) return <App snapshot={data} />;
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
              Paste your private work order snapshot. Only job numbers, statuses
              and dates are used. Notes stay on this phone until you close the
              app. Nothing is sent to your team.
            </Text>
            <View
              style={{
                backgroundColor: "white",
                borderRadius: 14,
                padding: 14,
              }}
            >
              <TextInput
                accessibilityLabel="Work order snapshot"
                autoCorrect={false}
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                multiline
                style={{
                  height: 130,
                  color: "#162339",
                  textAlignVertical: "top",
                  fontSize: 16,
                }}
                placeholderTextColor="#53657d"
                placeholder="Paste snapshot here"
                maxLength={250000}
                value={raw}
                onChangeText={(v) => {
                  change(v);
                  warn(false);
                }}
              />
            </View>
            {error && (
              <Text accessibilityRole="alert" style={{ color: "white" }}>
                Couldn’t open this snapshot. Copy the complete work order file
                and try again.
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!raw.trim()}
              onPress={() => {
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
                Open work orders
              </Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
