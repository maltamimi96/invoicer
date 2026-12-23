import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { ChevronLeft, Search, Wallpaper, RefreshCw } from "lucide-react-native";

type Mode = "Search" | "Starred" | "Wallpaper";
type Tools = { token: object; open: (mode: Mode) => void; count: number };
const ToolsContext = createContext<Tools | null>(null);
const RegisterContext = createContext<((tools: Tools) => () => void) | null>(
  null,
);
export function HeaderToolsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [tools, setTools] = useState<Tools | null>(null);
  const register = useCallback((next: Tools) => {
    setTools(next);
    return () =>
      setTools((current) => (current?.token === next.token ? null : current));
  }, []);
  return (
    <RegisterContext.Provider value={register}>
      <ToolsContext.Provider value={tools}>{children}</ToolsContext.Provider>
    </RegisterContext.Provider>
  );
}
export function useHeaderTools(
  open: (mode: Mode) => void,
  count: number,
): boolean {
  const register = useContext(RegisterContext);
  const token = useRef({});
  useEffect(
    () => register?.({ token: token.current, open, count }),
    [register, open, count],
  );
  return !!register;
}

type Props = {
  title: string;
  audience: string;
  avatar?: React.ReactNode;
  backLabel: string;
  onBack: () => void;
  titleLabel: string;
  onTitle: () => void;
  titleDisabled?: boolean;
  expanded?: boolean;
  backDisabled?: boolean;
  refreshLabel: string;
  onRefresh?: () => void;
  loading?: boolean;
  toolsEnabled?: boolean;
  extra?: React.ReactNode;
};
export default function GlassHeader({
  title,
  audience,
  avatar,
  backLabel,
  onBack,
  titleLabel,
  onTitle,
  titleDisabled,
  expanded,
  backDisabled,
  refreshLabel,
  onRefresh,
  loading,
  toolsEnabled = true,
  extra,
}: Props) {
  const registered = useContext(ToolsContext);
  const tools = toolsEnabled ? registered : null;
  return (
    <View style={s.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        disabled={backDisabled}
        onPress={onBack}
        style={({ pressed }) => [
          s.glass,
          s.circle,
          pressed && s.pressed,
          backDisabled && s.disabled,
        ]}
      >
        <ChevronLeft size={24} color="#fff" strokeWidth={1.8} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={titleLabel}
        accessibilityValue={{ text: `${title}. ${audience}` }}
        accessibilityHint={
          onRefresh ? `Hold to ${refreshLabel.toLowerCase()}` : undefined
        }
        accessibilityState={{ expanded, disabled: !!titleDisabled }}
        accessibilityActions={
          onRefresh ? [{ name: "refresh", label: refreshLabel }] : undefined
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "refresh" && !loading)
            onRefresh?.();
        }}
        disabled={titleDisabled}
        onPress={onTitle}
        onLongPress={loading ? undefined : onRefresh}
        style={({ pressed }) => [s.glass, s.identity, pressed && s.pressed]}
      >
        {avatar && <View style={s.avatar}>{avatar}</View>}
        <View style={s.copy}>
          <Text numberOfLines={1} style={s.title}>
            {title}
          </Text>
          <Text style={s.audience}>{audience}</Text>
        </View>
      </Pressable>
      <View style={s.space} />
      {tools ? (
        <View style={[s.glass, s.tools]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search messages"
            onPress={() => tools.open("Search")}
            style={({ pressed }) => [s.action, pressed && s.pressed]}
          >
            <Search size={20} color="#fff" strokeWidth={1.7} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Chat wallpaper"
            onPress={() => tools.open("Wallpaper")}
            style={({ pressed }) => [s.action, pressed && s.pressed]}
          >
            <Wallpaper size={20} color="#fff" strokeWidth={1.7} />
          </Pressable>
        </View>
      ) : onRefresh ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={refreshLabel}
          accessibilityState={{ disabled: !!loading }}
          disabled={loading}
          onPress={onRefresh}
          style={({ pressed }) => [s.glass, s.circle, pressed && s.pressed]}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <RefreshCw size={19} color="#fff" strokeWidth={1.7} />
          )}
        </Pressable>
      ) : null}
      {extra}
    </View>
  );
}
const s = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    minHeight: 56,
    backgroundColor: "#101319",
  },
  glass: {
    backgroundColor: "rgba(255,255,255,0.065)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.10)",
    borderTopColor: "rgba(255,255,255,0.27)",
    borderRadius: 28,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    shadowOpacity: 0.18,
  },
  circle: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
    paddingLeft: 5,
    paddingRight: 10,
    paddingVertical: 4,
    flexShrink: 1,
    minWidth: 0,
  },
  avatar: {
    width: 34,
    height: 34,
    flexShrink: 0,
    borderRadius: 17,
    overflow: "hidden",
  },
  copy: { flexShrink: 1, minWidth: 0 },
  title: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "600",
    color: "#fff",
    letterSpacing: -0.2,
  },
  audience: { fontSize: 10, lineHeight: 13, color: "#c3c9d3" },
  space: { flex: 1 },
  tools: { flexDirection: "row", flexShrink: 0, overflow: "hidden" },
  action: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
  },
  pressed: { backgroundColor: "rgba(255,255,255,0.17)" },
  disabled: { opacity: 0.5 },
});
