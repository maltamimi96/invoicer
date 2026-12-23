import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path, Defs, LinearGradient, Stop, Rect } from "react-native-svg";

const themes = [
  {
    id: "midnight",
    name: "Midnight",
    surface: "#0a172e",
    middle: "#173556",
    edge: "#175372",
  },
  {
    id: "mist",
    name: "Mist",
    surface: "#c6dcf8",
    middle: "#bdd6ec",
    edge: "#90b4e0",
  },
  {
    id: "linen",
    name: "Linen",
    surface: "#e6d5c0",
    middle: "#f3e2d3",
    edge: "#d1b8a6",
  },
  {
    id: "sage",
    name: "Sage",
    surface: "#aacfc6",
    middle: "#d7eadb",
    edge: "#91c2b1",
  },
  {
    id: "plain",
    name: "Plain",
    surface: "#d8e0ea",
    middle: "#d8e0ea",
    edge: "#d8e0ea",
  },
] as const;
const themeFor = (value: string) =>
  themes.find((t) => t.id === value) || themes[0];

// Lightweight colour surfaces keep the chat available offline.
function Surface({ theme }: { theme: (typeof themes)[number] }) {
  const id = "tone" + theme.id;
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={id} x1="0%" y1="0%" x2="92%" y2="100%">
          <Stop offset="0%" stopColor={theme.middle} />
          <Stop offset="55%" stopColor={theme.surface} />
          <Stop offset="100%" stopColor={theme.edge} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}
export default function Wallpaper({ value }: { value: string }) {
  const theme = themeFor(value);
  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.surface }]}
    >
      <Surface theme={theme} />
    </View>
  );
}

export function WallpaperChoices({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const current = themeFor(value).id;
  return (
    <View style={s.choices}>
      {themes.map((theme) => {
        const selected = current === theme.id;
        return (
          <Pressable
            key={theme.id}
            accessibilityRole="radio"
            accessibilityLabel={`${theme.name} chat background`}
            accessibilityState={{ checked: selected, selected }}
            onPress={() => onChange(theme.id)}
            style={({ pressed }) => [s.choice, pressed && s.pressed]}
          >
            <View
              style={[
                s.swatch,
                { backgroundColor: theme.surface },
                selected && s.selected,
              ]}
            >
              <Surface theme={theme} />
              {selected && (
                <View style={s.tick} accessible={false}>
                  <Svg width={13} height={13} viewBox="0 0 16 16">
                    <Path
                      d="M3 8l3 3 7-7"
                      stroke="#ffffff"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  </Svg>
                </View>
              )}
            </View>
            <Text style={[s.label, selected && s.activeLabel]}>
              {theme.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
const s = StyleSheet.create({
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  choice: { flexBasis: 82, flexGrow: 1, maxWidth: 118, minHeight: 98, gap: 7 },
  swatch: {
    height: 72,
    borderWidth: 1,
    borderColor: "#d4dbe4",
    borderRadius: 14,
    overflow: "hidden",
  },
  selected: { borderWidth: 2, borderColor: "#2459bd" },
  tick: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 21,
    height: 21,
    borderRadius: 11,
    backgroundColor: "#2459bd",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#ffffff",
  },
  label: {
    color: "#536780",
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
    fontWeight: "500",
  },
  activeLabel: { color: "#162339", fontWeight: "700" },
  pressed: { opacity: 0.7 },
});
