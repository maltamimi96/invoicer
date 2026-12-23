import React from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import Wallpaper from "./Wallpaper";

import type { RecentText } from "../../field-preview/recentText";
import type { Target } from "../../field-preview/messaging";
const noop = () => () => {};
// A purely presentational, bounded preview. No composer, gestures, files,
// portrait requests, read receipts or other live conversation hooks.
export default function ChatOpening({
  recent,
  target,
}: {
  recent?: RecentText;
  target: Target;
}) {
  const lines = React.useSyncExternalStore(recent?.subscribe ?? noop, () =>
    AppState.currentState === "active" ? (recent?.read(target) ?? null) : null,
  );
  if (lines)
    return (
      <View
        style={s.surface}
        pointerEvents="none"
        testID="recent-text"
        accessibilityState={{ busy: true }}
      >
        <Wallpaper value="midnight" />
        <View
          style={{
            flex: 1,
            justifyContent: "flex-end",
            overflow: "hidden",
            gap: 9,
          }}
        >
          {lines.map((line, index) => {
            const date = new Date(line.created_at);
            const previous = lines[index - 1];
            const day = date.toDateString();
            const first =
              !previous || day !== new Date(previous.created_at).toDateString();
            const quote = line.content.match(
              /^> ([^:\n]{1,100}): ([\s\S]*?)\n\n([\s\S]+)$/,
            );
            const grouped =
              previous &&
              line.mine === previous.mine &&
              previous.author === line.author &&
              date.getTime() - Date.parse(previous.created_at) < 300000;
            return (
              <React.Fragment key={line.id}>
                {first && (
                  <Text style={s.day}>
                    {day === new Date().toDateString()
                      ? "Today"
                      : date.toLocaleDateString(undefined, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                  </Text>
                )}
                <View
                  style={[
                    s.bubble,
                    line.mine && s.own,
                    grouped && { marginTop: -4 },
                  ]}
                >
                  {!line.mine && !grouped && (
                    <Text numberOfLines={1} style={s.author}>
                      {line.author}
                    </Text>
                  )}
                  {quote && (
                    <View
                      style={[
                        s.quote,
                        { backgroundColor: line.mine ? "#104eae" : "#152b46" },
                      ]}
                    >
                      <Text style={s.author} numberOfLines={1}>
                        {quote[1]}
                      </Text>
                      <Text
                        numberOfLines={3}
                        style={{
                          fontSize: 13,
                          lineHeight: 18,
                          color: "#e1eeff",
                        }}
                      >
                        {quote[2]}
                      </Text>
                    </View>
                  )}
                  <Text style={s.text} numberOfLines={8}>
                    {quote ? quote[3] : line.content}
                  </Text>
                  <Text style={s.time}>
                    {date.toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Text>
                </View>
              </React.Fragment>
            );
          })}
        </View>
        <View style={s.bar}>
          <View style={s.circle} />
          <View style={[s.circle, { flex: 1 }]} />
          <View style={s.circle} />
        </View>
      </View>
    );

  return (
    <View
      testID="chat-opening"
      accessible
      accessibilityLabel="Opening conversation"
      accessibilityState={{ busy: true }}
      style={s.surface}
    >
      <Wallpaper value="midnight" />
      <View style={[s.line, { width: "54%", opacity: 0.35 }]} />
      <View style={[s.line, s.sent]} />
      <View style={[s.line, { width: "67%", height: 54 }]} />
      <View style={s.bar}>
        <View style={s.circle} />
        <View style={[s.circle, { flex: 1 }]} />
        <View style={s.circle} />
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  day: {
    alignSelf: "center",
    backgroundColor: "#202b39",
    color: "#e0e7ef",
    borderRadius: 10,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 4,
    fontSize: 11,
    fontWeight: "500",
    letterSpacing: 0.2,
    marginTop: 3,
    marginBottom: 10,
    flexShrink: 0,
  },
  quote: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    minHeight: 44,
    gap: 2,
  },
  bubble: {
    maxWidth: "87%",
    alignSelf: "flex-start",
    flexShrink: 0,
    backgroundColor: "#26303e",
    paddingHorizontal: 13,
    paddingTop: 10,
    paddingBottom: 7,
    borderRadius: 18,
    borderBottomLeftRadius: 6,
    gap: 4,
  },
  own: {
    alignSelf: "flex-end",
    backgroundColor: "#134789",
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 6,
  },
  author: { fontSize: 12, fontWeight: "600", lineHeight: 22, color: "#82deff" },
  text: { fontSize: 16, lineHeight: 22, color: "white" },
  time: {
    fontSize: 11,
    lineHeight: 14,
    color: "#d7e5fe",
    alignSelf: "flex-end",
  },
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
