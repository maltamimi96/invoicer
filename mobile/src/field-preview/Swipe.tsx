import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  Reply,
  MailOpen,
  Mail,
  MoreHorizontal,
  Forward,
} from "lucide-react-native";
import {
  SWIPE_COMMIT,
  SWIPE_INTENT,
  SWIPE_VERTICAL_SLOP,
  swipeIntent,
  swipeRelease,
} from "./swipeRules";

type Right = {
  label: string;
  action: () => void;
  icon: "reply" | "read" | "unread";
};
type Left = { label: string; action: () => void; icon: "more" | "forward" };
type Props = { right?: Right; left?: Left; children: React.ReactNode };
const icons = {
  reply: Reply,
  read: MailOpen,
  unread: Mail,
  more: MoreHorizontal,
  forward: Forward,
};

// Swipe-to-commit: child Pressables keep taps/holds, while horizontal intent
// activates the pan and cancels their pending press. No JS work occurs per frame.
export default function Swipe({ right, left, children }: Props) {
  const x = useSharedValue(0),
    origin = useSharedValue(0);
  const touchX = useSharedValue(0),
    touchY = useSharedValue(0),
    touchedAt = useSharedValue(0);
  const active = useSharedValue(false),
    ended = useSharedValue(false);
  const reduced = useReducedMotion();
  const latest = useRef({ right, left });
  latest.current = { right, left };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelAnimation(x);
    };
  }, [x]);
  const rightKey = right ? `${right.icon}:${right.label}` : "";
  const leftKey = left ? `${left.icon}:${left.label}` : "";
  useEffect(() => {
    // Recycled rows and permission/action changes must not retain a reveal.
    cancelAnimation(x);
    x.set(0);
    origin.set(0);
    active.set(false);
    ended.set(true);
  }, [rightKey, leftKey, x, origin, active, ended]);
  const commit = useCallback((direction: number, key: string) => {
    // A queued callback must not run after unmount/background or after its
    // semantic action was removed (for example, a permission refresh).
    if (!mounted.current || AppState.currentState !== "active") return;
    const action = direction > 0 ? latest.current.right : latest.current.left;
    if (action && `${action.icon}:${action.label}` === key) action.action();
  }, []);
  const pan = useMemo(() => {
    const hasRight = !!rightKey,
      hasLeft = !!leftKey;
    function settle(velocity = 0) {
      "worklet";
      x.set(
        withSpring(0, {
          duration: 400,
          dampingRatio: 0.8,
          velocity,
          overshootClamping: true,
          reduceMotion: ReduceMotion.System,
        }),
      );
    }
    return Gesture.Pan()
      .enabled(hasRight || hasLeft)
      .minPointers(1)
      .maxPointers(1)
      .manualActivation(true)
      .activeOffsetX([-SWIPE_INTENT, SWIPE_INTENT])
      .failOffsetY([-SWIPE_VERTICAL_SLOP, SWIPE_VERTICAL_SLOP])
      .shouldCancelWhenOutside(false)
      .cancelsTouchesInView(true)
      .onTouchesDown((event, manager) => {
        if (event.numberOfTouches !== 1) {
          manager.fail();
          return;
        }
        const touch = event.allTouches[0];
        if (!touch) {
          manager.fail();
          return;
        }
        cancelAnimation(x);
        origin.set(x.get());
        touchX.set(touch.absoluteX);
        touchY.set(touch.absoluteY);
        touchedAt.set(Date.now());
        active.set(false);
        ended.set(false);
      })
      .onTouchesMove((event, manager) => {
        if (event.numberOfTouches !== 1) {
          manager.fail();
          return;
        }
        if (active.get()) return;
        const touch = event.allTouches[0];
        if (!touch) {
          manager.fail();
          return;
        }
        const decision = swipeIntent(
          touch.absoluteX - touchX.get(),
          touch.absoluteY - touchY.get(),
          Date.now() - touchedAt.get(),
          hasRight,
          hasLeft,
        );
        if (decision === "fail") manager.fail();
        else if (decision === "activate") manager.activate();
      })
      .onStart(() => {
        active.set(true);
      })
      .onUpdate((event) => {
        const next = origin.get() + event.translationX;
        // Track the finger directly; unsupported directions reveal no action.
        x.set(next > 0 ? (hasRight ? next : 0) : hasLeft ? next : 0);
      })
      .onEnd((event, success) => {
        if (ended.get()) return;
        ended.set(true);
        // Use this gesture's own travel, never a caught spring's old offset,
        // to avoid a tiny second drag triggering another action.
        const direction = success
          ? swipeRelease(
              event.translationX,
              event.translationY,
              hasRight,
              hasLeft,
            )
          : 0;
        const revealed = swipeRelease(
          x.get(),
          event.translationY,
          hasRight,
          hasLeft,
        );
        settle(event.velocityX);
        if (direction && direction === revealed)
          scheduleOnRN(commit, direction, direction > 0 ? rightKey : leftKey);
      })
      .onFinalize(() => {
        active.set(false);
        if (!ended.get()) settle();
        ended.set(true);
      });
  }, [
    rightKey,
    leftKey,
    commit,
    x,
    origin,
    touchX,
    touchY,
    touchedAt,
    active,
    ended,
  ]);
  const content = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }],
  }));
  const rightCue = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, x.get() / SWIPE_COMMIT));
    return {
      opacity: progress,
      transform: reduced ? [] : [{ translateX: -8 * (1 - progress) }],
    };
  });
  const leftCue = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, -x.get() / SWIPE_COMMIT));
    return {
      opacity: progress,
      transform: reduced ? [] : [{ translateX: 8 * (1 - progress) }],
    };
  });
  const rightReady = useAnimatedStyle(() => ({
    opacity:
      x.get() >= SWIPE_COMMIT &&
      (!active.get() || x.get() - origin.get() >= SWIPE_COMMIT)
        ? 1
        : 0,
  }));
  const leftReady = useAnimatedStyle(() => ({
    opacity:
      x.get() <= -SWIPE_COMMIT &&
      (!active.get() || x.get() - origin.get() <= -SWIPE_COMMIT)
        ? 1
        : 0,
  }));
  if (!right && !left) return <>{children}</>;
  function cue(action: Right | Left, direction: "right" | "left") {
    const Icon = icons[action.icon];
    return (
      <Animated.View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          s.cue,
          direction === "right" ? s.leading : s.trailing,
          direction === "right" ? rightCue : leftCue,
        ]}
      >
        <View style={s.circle}>
          <Animated.View
            style={[s.ready, direction === "right" ? rightReady : leftReady]}
          />
          <Icon size={21} color="#194ba3" />
        </View>
        <Text numberOfLines={2} style={s.label}>
          {action.label}
        </Text>
      </Animated.View>
    );
  }
  return (
    <View style={s.row}>
      {right && cue(right, "right")}
      {left && cue(left, "left")}
      <GestureDetector gesture={pan} touchAction="pan-y">
        <Animated.View collapsable={false} style={content}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}
const s = StyleSheet.create({
  row: { position: "relative" },
  cue: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: SWIPE_COMMIT,
    justifyContent: "center",
    alignItems: "center",
    gap: 4,
  },
  leading: { left: 0 },
  trailing: { right: 0 },
  circle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#e8f0ff",
    justifyContent: "center",
    alignItems: "center",
  },
  ready: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 19,
    borderWidth: 2,
    borderColor: "#2459bd",
    backgroundColor: "#d8e7ff",
  },
  label: {
    color: "#194ba3",
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "600",
    textAlign: "center",
    paddingHorizontal: 4,
  },
});
