import React from "react";
import { StyleSheet, View } from "react-native";
import Wallpaper from "./Wallpaper";

// Keep the navigation and conversation surface in place during both access
// checks. No interactive composer or message side effects until authorised.
export default function ChatOpening() {
  return (
    <View
      testID="chat-opening"
      accessible
      accessibilityLabel="Opening conversation"
      accessibilityState={{ busy: true }}
      style={styles.surface}
    >
      <Wallpaper value="midnight" />
      <View style={[styles.line, { width: "54%", opacity: 0.35 }]} />
      <View style={[styles.line, styles.sent]} />
      <View style={[styles.line, { width: "67%", height: 54 }]} />
      <View style={styles.bar}>
        <View style={styles.circle} />
        <View style={[styles.circle, { flex: 1 }]} />
        <View style={styles.circle} />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  surface: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "#101319",
    padding: 12,
    gap: 9,
  },
  line: {
    height: 38,
    borderRadius: 18,
    backgroundColor: "rgba(211,228,252,0.09)",
  },
  sent: {
    width: "40%",
    alignSelf: "flex-end",
    backgroundColor: "rgba(66,142,252,0.16)",
  },
  bar: { flexDirection: "row", gap: 8, marginTop: 12 },
  circle: {
    width: 42,
    height: 42,
    borderRadius: 22,
    backgroundColor: "rgba(211,228,252,0.12)",
  },
});
