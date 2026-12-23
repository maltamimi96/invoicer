import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

const themes = [
  {
    id: "linen",
    name: "Linen",
    surface: "#f4f0e8",
    ink: "#d7cfc2",
    patterned: true,
  },
  {
    id: "mist",
    name: "Mist",
    surface: "#eef3f8",
    ink: "#cdd9e4",
    patterned: true,
  },
  {
    id: "sage",
    name: "Sage",
    surface: "#eff3ed",
    ink: "#cdd8c8",
    patterned: true,
  },
  {
    id: "plain",
    name: "Plain",
    surface: "#f8f9fb",
    ink: "#d6dce5",
    patterned: false,
  },
  {
    id: "midnight",
    name: "Midnight",
    surface: "#172635",
    ink: "#304354",
    patterned: true,
  },
] as const;
const themeFor = (value: string) =>
  themes.find((theme) => theme.id === value) || themes[0];

// Original outline drawings. The loose placement and varied angles avoid a visible grid.
// Every motif is centred on a small local canvas, then repeated as one offset tile.
const motifs = [
  {
    x: 24,
    y: 27,
    angle: -10,
    d: "M-20 1L0-16 20 1M-15-2V19H15V-2M-4 19V7H5V19M8-8V-18H14V-3M-10 4H-7V8H-10Z",
  },
  {
    x: 181,
    y: 34,
    angle: 13,
    d: "M-16-12H15Q21-12 21-6V8Q21 14 15 14H-3L-13 21V14H-16Q-22 14-22 8V-6Q-22-12-16-12ZM-12-3H11M-12 4H3",
  },
  { x: 100, y: 82, angle: 16, d: "M3-21L-13 3H0L-3 21 14-4H2Z" },
  {
    x: 260,
    y: 104,
    angle: -23,
    d: "M-5-16H5V14L0 23-5 14ZM-5-10H5M-5 14H5M0 23V20M-5-16V-21H5V-16",
  },
  {
    x: 40,
    y: 172,
    angle: 19,
    d: "M-23-12L23-21 7 22-2 3-23-12ZM-2 3L23-21M-2 3L-5 17 2 11",
  },
  {
    x: 171,
    y: 188,
    angle: -24,
    d: "M-9-20L-3-11 4-13 6-20C18-13 16 0 5 4L3 22Q0 27-5 23L-5 4C-17 0-19-13-9-20ZM-2 18V19",
  },
  {
    x: 277,
    y: 237,
    angle: 12,
    d: "M0-17L5-5 18-3 8 5 11 18 0 11-11 18-8 5-18-3-5-5ZM22-19V-13M19-16H25",
  },
  {
    x: 27,
    y: 285,
    angle: -8,
    d: "M-17-5Q-17-18-3-18H5Q17-18 17-5V13H-17ZM-7-5A7 7 0 1 0 7-5A7 7 0 1 0-7-5M17 5H29V13H17M23 5V9M29 5V9M-17 13V18H-9V13",
  },
  {
    x: 125,
    y: 309,
    angle: 24,
    d: "M-14 16C-17-4-7-18 15-18C17 5 6 19-14 16ZM-14 16L8-11M-5 4L-9-5M2-3L10 0",
  },
  {
    x: 225,
    y: 325,
    angle: -16,
    d: "M-20-5H20V8H-20ZM-13-5V1M-5-5V4M3-5V1M11-5V4",
  },
  { x: 228, y: 166, angle: 6, d: "M-10 0H10M0-10V10M-6-6L6 6M6-6L-6 6" },
  {
    x: 91,
    y: 223,
    angle: -19,
    d: "M-14-15H2L12-8 5-1-2-7H-14ZM-5-7L-3 21H4L3-3M-14-15L-20-11-14-7",
  },
] as const;

export default function Wallpaper({ value }: { value: string }) {
  const theme = themeFor(value);
  const [size, setSize] = useState({ width: 390, height: 844 });
  const tiles = useMemo(() => {
    const items: { x: number; y: number; key: string }[] = [];
    for (let row = -1; row <= Math.ceil(size.height / 370); row++) {
      for (let col = -1; col <= Math.ceil(size.width / 320); col++) {
        items.push({
          x: col * 320 + (Math.abs(row) % 2) * 113,
          y: row * 370,
          key: `${row}:${col}`,
        });
      }
    }
    return items;
  }, [size]);
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        StyleSheet.absoluteFillObject,
        { backgroundColor: theme.surface, overflow: "hidden" },
      ]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0)
          setSize((old) =>
            old.width === width && old.height === height
              ? old
              : { width, height },
          );
      }}
    >
      {theme.patterned && (
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${size.width} ${size.height}`}
          preserveAspectRatio="none"
        >
          {tiles.flatMap((tile) =>
            motifs.map((motif, index) => (
              <Path
                key={`${tile.key}:${index}`}
                d={motif.d}
                transform={`translate(${tile.x + motif.x} ${tile.y + motif.y}) rotate(${motif.angle})`}
                stroke={theme.ink}
                strokeWidth={1.05}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            )),
          )}
        </Svg>
      )}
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
              {theme.patterned && (
                <Svg width="100%" height="100%" viewBox="0 0 95 70">
                  <Path
                    d={motifs[0].d}
                    transform="translate(29 29) rotate(-10)"
                    stroke={theme.ink}
                    strokeWidth={1.25}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <Path
                    d={motifs[4].d}
                    transform="translate(79 65) rotate(19)"
                    stroke={theme.ink}
                    strokeWidth={1.25}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
              )}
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
