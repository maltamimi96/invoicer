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
import {
  BriefcaseBusiness,
  MessagesSquare,
  CalendarDays,
  Ellipsis,
} from "lucide-react-native";

const tabs = {
  Chats: MessagesSquare,
  Jobs: BriefcaseBusiness,
  Schedule: CalendarDays,
  More: Ellipsis,
};
export type Tab = keyof typeof tabs;
export function Navigation({
  active,
  onChange,
}: {
  active: Tab;
  onChange: (t: Tab) => void;
}) {
  const [keyboard, visible] = useState(Keyboard.isVisible());
  const [opaque, setOpaque] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => visible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => visible(false));
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then(setOpaque)
      .catch(() => setOpaque(true));
    const transparency = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setOpaque,
    );
    return () => {
      show.remove();
      hide.remove();
      transparency.remove();
    };
  }, []);
  if (keyboard) return null;
  const compact = width < 350 || fontScale > 1.25;
  return (
    <View
      accessibilityRole="tablist"
      style={[
        s.dock,
        { backgroundColor: opaque ? "white" : "rgba(255,255,255,0.94)" },
      ]}
    >
      {(Object.keys(tabs) as Tab[]).map((label) => {
        const Icon = tabs[label],
          selected = active === label,
          color = selected ? "#b52919" : "#1b293d";
        return (
          <Pressable
            key={label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={label}
            onPress={() => onChange(label)}
            style={({ pressed }) => [
              s.tab,
              selected && s.selected,
              pressed && s.pressed,
            ]}
          >
            <Icon
              color={color}
              strokeWidth={selected ? 2.45 : 1.95}
              size={23}
              fill={selected ? "#ffd4cd" : "none"}
            />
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
    position: "absolute",
    bottom: 8,
    width: "94%",
    maxWidth: 480,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    padding: 5,
    borderRadius: 40,
    borderColor: "white",
    borderWidth: 1,
    shadowColor: "#102947",
    shadowOpacity: 0.19,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 9,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 56,
    borderRadius: 30,
  },
  selected: { backgroundColor: "#ffebe7" },
  pressed: { backgroundColor: "#d5e4f8" },
});
