import {
  MessagesSquare,
  BriefcaseBusiness,
  CalendarDays,
  LayoutGrid,
} from "lucide-react-native";
import React, { useState, useEffect } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
// Native rendering of the approved phone prototype's 24-unit glyphs.
const glyphs = {
  Chats: ["M3 9V4H21V14L18 17H10L5 21V17H3V15M10 10H17", 3, 10],
  Jobs: ["M8 7V3H16V7M9 14H6L3 11V7H21V11L18 14H15M3 11V20H21V11", 10, 12],
  Schedule: ["M3 10H21M8 2V7M16 2V7M3 5H21V17L17 21H3Z", 6, 13],
  More: ["M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM15 15H21V21H15Z", 16, 16],
  Tasks: ["M8 5H4V21H17L20 18V5H16M8 3H16V7H8ZM8 13L11 16L16 11", 10, 3],
  Orders: [
    "M3 7L12 2L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22M8 5L16 9",
    10,
    10,
  ],
  Group: [
    "M2 21V18L6 14H12L16 18V21M13 7A4 4 0 1 1 5 7A4 4 0 1 1 13 7M16 4L19 7L16 10M17 14L22 19V21",
    7,
    14,
  ],
} as const;
export function KIcon({
  name,
  color,
  size = 23,
}: {
  name: keyof typeof glyphs;
  color: string;
  size?: number;
}) {
  const [path, x, y] = glyphs[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d={path}
        stroke={color}
        strokeWidth={1.8}
        strokeLinejoin="miter"
        strokeLinecap="butt"
      />
      <Rect x={x} y={y} width={4} height={4} fill="#db3e21" />
    </Svg>
  );
}
const tabs = ["Chats", "Jobs", "Schedule", "More"] as const;
export type Tab = (typeof tabs)[number];
export function Navigation({
  active,
  onChange,
  dark = active === "Chats",
}: {
  active: Tab;
  dark?: boolean;
  onChange: (t: Tab) => void;
}) {
  const icons = {
    Chats: MessagesSquare,
    Jobs: BriefcaseBusiness,
    Schedule: CalendarDays,
    More: LayoutGrid,
  };
  const [keyboard, visible] = useState(Keyboard.isVisible());
  const [reduceTransparency, setReduceTransparency] = useState(true);
  useEffect(() => {
    let mounted = true;
    let changed = false;
    const event = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      (value) => {
        changed = true;
        if (mounted) setReduceTransparency(value);
      },
    );
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((value) => {
        if (mounted && !changed) setReduceTransparency(value);
      })
      .catch(() => {
        /* Keep the opaque fallback if the setting is unavailable. */
      });
    return () => {
      mounted = false;
      event.remove();
    };
  }, []);

  const { width, fontScale } = useWindowDimensions();
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => visible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => visible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  if (keyboard) return null;
  const compact = width < 350 || fontScale > 1.25;
  return (
    <View
      accessibilityRole="tablist"
      style={[
        s.dock,
        dark && s.darkDock,
        dark && reduceTransparency && { backgroundColor: "#1e1e21" },
      ]}
    >
      {dark && !reduceTransparency && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFillObject, s.glaze]}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="dockSheen" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#fff" stopOpacity={0.17} />
                <Stop offset="13%" stopColor="#fff" stopOpacity={0.05} />
                <Stop offset="70%" stopColor="#fff" stopOpacity={0} />
                <Stop offset="100%" stopColor="#fff" stopOpacity={0.04} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#dockSheen)" />
          </Svg>
        </View>
      )}
      {tabs.map((label) => {
        const selected = active === label,
          color = selected ? "#fff" : dark ? "#a3a3ac" : "#343842",
          Icon = icons[label];
        return (
          <Pressable
            key={label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={label}
            onPress={() => onChange(label)}
            style={({ pressed }) => [
              s.tab,
              selected && (dark ? s.darkActive : s.active),
              pressed && (dark ? s.darkPressed : s.pressed),
            ]}
          >
            <Icon color={color} size={22} strokeWidth={selected ? 2.2 : 1.85} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
              adjustsFontSizeToFit
              style={{
                color,
                fontWeight: selected ? "700" : "500",
                fontSize: compact ? 11 : 12,
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
const s = StyleSheet.create({
  dock: {
    backgroundColor: "#ffffff",
    alignSelf: "center",
    width: "92%",
    maxWidth: 520,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#e7e9ef",
    borderRadius: 36,
    padding: 5,
    marginTop: 5,
    marginBottom: 7,
    shadowColor: "#0b1b3b",
    shadowOpacity: 0.15,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 5 },
    elevation: 7,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 53,
    borderRadius: 28,
  },
  glaze: { borderRadius: 36, overflow: "hidden" },
  darkDock: {
    position: "absolute",
    bottom: 0,
    zIndex: 10,
    backgroundColor: "rgba(42,42,45,0.99)",
    borderColor: "#505054",
    borderTopColor: "#76767a",
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    marginTop: 8,
    marginBottom: 8,
  },
  darkActive: {
    backgroundColor: "#101012",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#29292c",
  },
  darkPressed: { backgroundColor: "#414149" },
  active: { backgroundColor: "#075be3" },
  pressed: { backgroundColor: "#dbe9fc" },
});
