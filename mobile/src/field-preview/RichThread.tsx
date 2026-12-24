import { isPhoto, recentMedia } from "../../field-preview/photo";
import { useTextOutbox } from "./useTextOutbox";
import { useHeaderTools } from "./GlassHeader";
import { useChatTones } from "./useChatTones";
import { useActivity } from "./useActivity";
import { receiptTicks, receiptLabel, type Receipt } from "./activityRules";
import { PersonAvatar } from "./Inbox";
import Wallpaper, { WallpaperChoices } from "./Wallpaper";
import Swipe from "./Swipe";
import { useChatPreferences } from "./chatPreferences";
import Animated, {
  FadeIn,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Clipboard,
  Animated as Motion,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  AtSign,
  Clock,
  Check,
  CheckCheck,
  Search,
  Star,
  Palette,
  Camera,
  ChevronRight,
  FileText,
  Mic,
  MoreHorizontal,
  Plus,
  Reply,
  Send,
  X,
} from "lucide-react-native";
import type {
  RichProps,
  Message,
  Destination,
  Choice,
  Outgoing,
  Ref,
} from "../../field-preview/messaging";
import { PrivateSheet, PrivacyReady } from "./ScreenSafety";
import {
  MediaPicker,
  MediaCard,
  cleanupMedia,
  type LocalMedia,
} from "./ChatMedia";
const C = {
  navy: "#162339",
  blue: "#2459bd",
  red: "#c03924",
  light: "#f3f6fa",
  line: "#dce5f0",
  muted: "#536780",
};
const emojis = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const refKey = (ref: Ref) => `${ref.kind}:${ref.id}`;
type Mode = "voice" | "photo" | "camera" | "file";
// This transient bubble follows the newest message. It is never itself a
// message, so it has no receipt, timestamp or message action targets.
const TypingBubble = React.memo(function TypingBubble({
  dark,
}: {
  dark: boolean;
}) {
  const reduced = useReducedMotion();
  const beat = useRef(new Motion.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Motion.loop(
      Motion.timing(beat, {
        toValue: 1,
        duration: 1080,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
        isInteraction: false,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      beat.setValue(0);
    };
  }, [beat, reduced]);
  const color = dark ? "#d0dded" : "#536780";
  return (
    <Animated.View
      entering={FadeIn.duration(140).reduceMotion(ReduceMotion.System)}
      accessible
      accessibilityLabel="Typing…"
      accessibilityLiveRegion="polite"
      testID="typing-bubble"
      style={[s.typingBubble, { backgroundColor: dark ? "#26303e" : "#fff" }]}
    >
      {[0, 1, 2].map((i) => {
        const start = i * 0.135;
        const range = [start, start + 0.175, start + 0.35];
        return (
          <Motion.View
            key={i}
            testID={"typing-dot-" + i}
            style={{
              backgroundColor: color,
              width: 7,
              height: 7,
              borderRadius: 4,
              opacity: reduced
                ? 1
                : beat.interpolate({
                    inputRange: range,
                    outputRange: [0.57, 1, 0.57],
                    extrapolate: "clamp",
                  }),
              transform: [
                {
                  translateY: reduced
                    ? 0
                    : beat.interpolate({
                        inputRange: range,
                        outputRange: [1, -3, 1],
                        extrapolate: "clamp",
                      }),
                },
              ],
            }}
          />
        );
      })}
    </Animated.View>
  );
});

const tickEntry = FadeIn.duration(120).reduceMotion(ReduceMotion.System);
function Ticks({ receipt }: { receipt?: Receipt }) {
  const state = receiptTicks(receipt);
  const icon =
    state === "sent" ? (
      <Check size={17} strokeWidth={2.2} color="#d6e0ed" />
    ) : (
      <CheckCheck
        size={19}
        color={state === "read" ? "#56d6ff" : "#d6e0ed"}
        strokeWidth={state === "read" ? 2.9 : 2.2}
      />
    );
  // Only animate transitions. Reopening a long conversation should cost no entry animations.
  const previous = useRef(state);
  const changed = previous.current !== state;
  useLayoutEffect(() => {
    previous.current = state;
  }, [state]);
  return (
    <View
      accessible
      accessibilityLabel={receiptLabel(receipt)}
      style={s.receipt}
      testID={"ticks-" + state}
    >
      <Animated.View key={state} entering={changed ? tickEntry : undefined}>
        {icon}
      </Animated.View>
    </View>
  );
}
function Button({
  label,
  onPress,
  disabled,
  primary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        primary && s.primary,
        disabled && s.disabled,
        pressed && s.pressed,
      ]}
    >
      <Text style={[s.buttonText, primary && s.white]}>{label}</Text>
    </Pressable>
  );
}
function Sheet({
  title,
  children,
  close,
  busy = false,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  busy?: boolean;
}) {
  const reduced = useReducedMotion();
  return (
    <PrivateSheet
      visible
      transparent
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => !busy && close()}
    >
      <KeyboardAvoidingView
        style={s.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${title}`}
          disabled={busy}
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <View accessibilityViewIsModal style={s.sheet}>
          <View style={s.sheetHeader}>
            <Text accessibilityRole="header" style={s.sheetTitle}>
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              disabled={busy}
              onPress={close}
              style={s.icon}
            >
              <X color={C.muted} size={22} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.sheetContent}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </PrivateSheet>
  );
}
export default function RichThread(props: RichProps) {
  return (
    <Thread
      key={`${props.scope}:${props.target.kind}:${props.target.id}`}
      {...props}
    />
  );
}
function Thread(p: RichProps) {
  const prefs = useChatPreferences(
    [p.scope, p.target.kind, p.target.id].join("."),
  );
  const [tools, setTools] = useState<
    "Search" | "Starred" | "Media" | "Wallpaper" | null
  >(null);
  const [query, find] = useState("");
  const [expanded, expand] = useState(false);
  const openTools = React.useCallback((mode: typeof tools) => {
    find("");
    setTools(mode);
  }, []);
  const compactHeader = useHeaderTools(openTools, p.messages.length);

  const [body, setBody] = useState(""),
    [replyId, setReplyId] = useState<string | undefined>(),
    [refs, setRefs] = useState<Ref[]>([]),
    [file, setFile] = useState<LocalMedia | undefined>();
  const [actionId, setActionId] = useState<string | null>(null),
    [add, setAdd] = useState(false),
    [media, setMedia] = useState<Mode | null>(null),
    [reference, setReference] = useState(false),
    [search, setSearch] = useState(""),
    [typedMention, setTypedMention] = useState(false);
  const [forwardId, setForwardId] = useState<string | null>(null),
    [destination, setDestination] = useState<Destination | null>(null),
    [preview, setPreview] = useState<LocalMedia | null>(null),
    [downloads, setDownloads] = useState<Record<string, LocalMedia>>({});
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [highlight, setHighlight] = useState<string | null>(null);
  const privacyReady = React.useContext(PrivacyReady);
  const activity = useActivity(
    p,
    !!(
      !privacyReady ||
      tools ||
      actionId ||
      add ||
      media ||
      reference ||
      forwardId ||
      preview ||
      p.loading ||
      p.disabled
    ),
  );
  const dark = prefs.theme === "midnight";
  const muted = prefs.muted ?? Platform.OS === "android";
  const sentTone = useChatTones(
    p.messages,
    prefs.ready && !muted && !p.history?.reading,
    !!(
      media ||
      preview ||
      file?.mime === "audio/mp4" ||
      !privacyReady ||
      tools ||
      actionId ||
      add ||
      reference ||
      forwardId
    ),
  );
  const mounted = useRef(true),
    lock = useRef(false),
    owned = useRef(new Map<string, LocalMedia>()),
    log = useRef<ScrollView>(null),
    input = useRef<TextInput>(null),
    positions = useRef(new Map<string, number>()),
    follow = useRef(true),
    lastFocus = useRef("");
  const sendKey = useRef<{ signature: string; key: string } | null>(null),
    forwardKey = useRef<{ signature: string; key: string } | null>(null),
    notify = useRef(p.onDraft),
    reported = useRef<string | null>(null);
  notify.current = p.onDraft;
  const outbox = useTextOutbox(
    p,
    { body, replyId, refs },
    (d) => {
      setBody(d.body);
      setReplyId(d.replyId);
      setRefs(d.refs);
    },
    sentTone,
  );
  const dirty = !!((outbox.unsaved && outbox.warning) || file || forwardId);
  const pending = !!busy || !!media;
  useLayoutEffect(() => {
    const state = `${dirty}:${pending}`;
    if (reported.current !== state) {
      reported.current = state;
      notify.current(dirty, pending);
    }
  }, [dirty, pending]);
  const dispose = (value: LocalMedia) => {
    if (owned.current.delete(value.uri)) cleanupMedia(value);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      owned.current.forEach((value) => cleanupMedia(value));
      owned.current.clear();
      if (reported.current !== "false:false") {
        reported.current = "false:false";
        notify.current(false, false);
      }
    };
  }, []);
  const recent = recentMedia(p.messages);
  const previewKey = recent.map((m) => m.id).join("/");
  const [previews, setPreviews] = useState<
    Record<string, "loading" | "failed">
  >({});
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      setForeground(state === "active"),
    );
    return () => sub.remove();
  }, []);
  const sendingPhoto =
    busy === "Sending" && file && isPhoto(file.mime) ? file : null;
  // Keep a small per-thread file cache. A long photo conversation must not
  // retain every original until the user leaves it.
  const photos = useRef(new Map<string, LocalMedia>());
  function remember(id: string, value: LocalMedia) {
    const evicted: string[] = [];
    if (isPhoto(value.mime)) {
      const cache = photos.current;
      const old = cache.get(id);
      if (old && old.uri !== value.uri) dispose(old);
      cache.delete(id);
      cache.set(id, value);
      let bytes = 0;
      for (const [key, local] of [...cache].reverse()) {
        bytes += local.bytes;
        if (bytes <= 32 * 1024 * 1024 || preview?.uri === local.uri) continue;
        cache.delete(key);
        evicted.push(key);
        dispose(local);
      }
      setPreviews((old) => {
        const next = { ...old };
        delete next[id];
        return next;
      });
    }
    setDownloads((old) => {
      const next = { ...old, [id]: value };
      for (const key of evicted) delete next[key];
      return next;
    });
  }
  const pendingFiles = useRef(new Map<string, Promise<LocalMedia>>());
  function getFile(item: Message) {
    const cached = photos.current.get(item.id);
    if (cached) return Promise.resolve(cached);
    const pending = pendingFiles.current.get(item.id);
    if (pending) return pending;
    if (AppState.currentState !== "active")
      return Promise.reject(Error("CLOSED"));
    if (isPhoto(item.file?.mime))
      setPreviews((old) => ({ ...old, [item.id]: "loading" }));
    const work = p
      .download(item.file!)
      .then((value) => {
        if (!mounted.current || AppState.currentState !== "active") {
          cleanupMedia(value);
          throw Error("CLOSED");
        }
        const local = photos.current.get(item.id);
        if (local) {
          cleanupMedia(value);
          return local;
        }
        owned.current.set(value.uri, value);
        remember(item.id, value);
        return value;
      })
      .catch((error) => {
        if (mounted.current && isPhoto(item.file?.mime))
          setPreviews((old) => ({ ...old, [item.id]: "failed" }));
        throw error;
      })
      .finally(() => pendingFiles.current.delete(item.id));
    pendingFiles.current.set(item.id, work);
    return work;
  }
  useEffect(() => {
    if (p.disabled || p.loading || !foreground) return;
    let current = true;
    async function loadRecent() {
      for (const item of recent) {
        if (!current) return;
        // A fast confirmation can render the new row before the draft
        // hands its local file to the cache. Resume after that handoff.
        if (item.mine && sendingPhoto && isPhoto(item.file?.mime)) continue;
        if (!downloads[item.id]) {
          try {
            await getFile(item);
          } catch (e) {
            if (e instanceof Error && e.message === "ACCESS") return;
          }
        }
      }
    }
    void loadRecent();
    return () => {
      current = false;
    };
  }, [previewKey, p.disabled, p.loading, foreground, !!sendingPhoto]);
  const blocked = p.disabled || p.loading || !!busy,
    writeBlocked = blocked || !p.writable || !outbox.ready,
    canType =
      !writeBlocked ||
      (!!p.draftOnly && !p.loading && !busy && p.writable && outbox.ready);
  function replyTo(id: string) {
    if (writeBlocked || !p.messages.some((m) => m.id === id)) return;
    setReplyId(id);
    setActionId(null);
    invalidate();
    input.current?.focus();
  }
  function forwardTo(id: string) {
    if (
      writeBlocked ||
      !p.messages.some((m) => m.id === id) ||
      !p.destinations.length
    )
      return;
    setForwardId(id);
    setDestination(null);
    forwardKey.current = null;
    setActionId(null);
    setSearch("");
  }
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    expand(false);
  }, [actionId]);
  const limit = p.target.kind === "job" ? 2000 : 10000;
  const byId = React.useMemo(
    () => new Map(p.messages.map((m) => [m.id, m])),
    [p.messages],
  );
  const message = actionId ? byId.get(actionId) : undefined,
    forwardMessage = forwardId ? byId.get(forwardId) : undefined,
    quoted = replyId ? byId.get(replyId) : undefined;
  const choices = !reference
    ? []
    : p.choices.filter((choice) =>
        `${choice.label} ${choice.hint}`
          .toLowerCase()
          .includes(search.toLowerCase().trim()),
      );
  const destinations = !forwardId
    ? []
    : p.destinations.filter(
        (item) =>
          !(item.id === p.target.id && item.kind === p.target.kind) &&
          `${item.label} ${item.hint}`
            .toLowerCase()
            .includes(search.toLowerCase().trim()),
      );
  function jump(id: string) {
    const y = positions.current.get(id);
    if (y === undefined) {
      setNotice("The original message is outside the loaded history.");
      return;
    }
    follow.current = false;
    log.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
    setHighlight(id);
  }
  useEffect(() => {
    if (
      p.focusId &&
      lastFocus.current !== p.focusId &&
      positions.current.has(p.focusId)
    ) {
      lastFocus.current = p.focusId;
      jump(p.focusId);
    }
  }, [p.focusId, p.messages]);
  useEffect(() => {
    if (!p.writable) {
      if (file) dispose(file);
      setFile(undefined);
      setBody("");
      setRefs([]);
      setReplyId(undefined);
      sendKey.current = null;
      setActionId(null);
      setAdd(false);
      setMedia(null);
      setReference(false);
      setForwardId(null);
      setDestination(null);
    }
  }, [p.writable]);
  useEffect(() => {
    if (!destination) return;
    const current = p.destinations.find(
      (item) => item.id === destination.id && item.kind === destination.kind,
    );
    if (!current) {
      setDestination(null);
      forwardKey.current = null;
      setError("This forwarding destination is no longer available.");
    } else if (
      current.label !== destination.label ||
      current.hint !== destination.hint
    ) {
      setDestination(current);
    }
  }, [p.destinations, destination]);
  function report(e: unknown) {
    const code = e instanceof Error ? e.message : "";
    setError(
      code === "ACCESS"
        ? "Access has changed. Refresh this conversation before continuing."
        : code === "UNAVAILABLE"
          ? "This messaging feature is unavailable. Try again after refreshing."
          : code === "UPLOAD"
            ? "The attachment could not be uploaded. It remains in your draft for retry."
            : code === "INVALID"
              ? "The request could not be accepted. Check the text, attachment and selected records."
              : code === "REQUEST"
                ? "This request could not be verified. Refresh and check the conversation before retrying."
                : "Could not confirm the action. Your draft is kept; retrying unchanged content uses the same request.",
    );
  }
  async function run(label: string, work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      if (mounted.current) report(e);
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  function invalidate() {
    sendKey.current = null;
  }
  function pickRef(choice: Choice) {
    if (writeBlocked) return;
    if (refs.length >= 10) {
      setNotice("Up to 10 references per message.");
      setReference(false);
      return;
    }
    if (!refs.some((ref) => refKey(ref) === refKey(choice)))
      setRefs((old) => [...old, { kind: choice.kind, id: choice.id }]);
    if (typedMention)
      setBody((old) =>
        old.replace(/(?:^|\s)@[^@\n]*$/, (match) =>
          match.startsWith(" ") ? " " : "",
        ),
      );
    setReference(false);
    setTypedMention(false);
    setSearch("");
    invalidate();
    input.current?.focus();
  }
  const payload = (): Outgoing => ({
    body: body.trim() || (refs.length ? "Shared a reference" : ""),
    ...(replyId ? { replyId } : {}),
    ...(file ? { file } : {}),
    refs,
  });
  const canSend =
    !writeBlocked &&
    (!!body.trim() || !!file || refs.length > 0) &&
    body.length <= limit;
  async function send() {
    if (!canSend) return;
    activity.edit(false);
    const draft = payload(),
      signature = JSON.stringify(draft);
    if (sendKey.current?.signature !== signature)
      sendKey.current = { signature, key: p.requestId() };
    const key = sendKey.current.key;
    await run("Sending", async () => {
      if (!file) {
        if (outbox.queue.length >= 10) {
          setError("Send or remove a waiting message first.");
          return;
        }
        follow.current = true;
        if (
          !(await outbox.enqueue(
            { body: draft.body, replyId: draft.replyId, refs: draft.refs },
            key,
          ))
        )
          return;
      } else {
        if (outbox.queue.length) {
          setError(
            "Send the waiting text messages before adding an attachment.",
          );
          return;
        }
        follow.current = true;
        const id = await p.send(draft, key);
        if (!mounted.current) return;
        // The sender already owns a verified private copy. Transfer it from
        // the draft to the committed row rather than downloading it again.
        if (isPhoto(file.mime)) remember(id, file);
        else dispose(file);
        sentTone();
      }
      if (!mounted.current) return;
      setBody("");
      setFile(undefined);
      setReplyId(undefined);
      setRefs([]);
      sendKey.current = null;
      follow.current = true;
      if (p.history?.reading) p.history.move("latest");
    });
  }
  async function forward() {
    if (writeBlocked || !forwardMessage || !destination) return;
    const target = p.destinations.find(
      (item) => item.id === destination.id && item.kind === destination.kind,
    );
    if (!target) {
      setError("This destination is no longer available.");
      return;
    }
    const signature = JSON.stringify([
      forwardMessage.id,
      forwardMessage.content,
      forwardMessage.file,
      forwardMessage.refs,
      target.kind,
      target.id,
    ]);
    if (forwardKey.current?.signature !== signature)
      forwardKey.current = { signature, key: p.requestId() };
    const key = forwardKey.current.key;
    await run("Forwarding", async () => {
      await p.forward(forwardMessage, target, key);
      if (mounted.current) {
        setForwardId(null);
        setDestination(null);
        forwardKey.current = null;
        setNotice("Message forwarded.");
      }
    });
  }
  async function download(item: Message) {
    if (!item.file || blocked) return;
    const cached = downloads[item.id];
    if (cached) {
      setPreview(cached);
      return;
    }
    await run("Opening attachment", async () => {
      const downloaded = await getFile(item);
      if (!mounted.current) return;
      setPreview(downloaded);
    });
  }
  function referenceChips(items: Ref[], removable = false) {
    return (
      <View style={s.chips}>
        {items.map((ref) => {
          const choice = p.choices.find(
            (candidate) => refKey(candidate) === refKey(ref),
          );
          return (
            <View key={refKey(ref)} style={s.refChip}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  choice ? `Open ${choice.label}` : "Reference unavailable"
                }
                disabled={!choice || blocked}
                onPress={() => choice && p.openRef(choice)}
                style={s.refOpen}
              >
                <Text style={s.refLabel}>
                  {choice ? choice.label : "Reference unavailable"}
                </Text>
              </Pressable>
              {removable && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    choice
                      ? `Remove reference ${choice.label}`
                      : "Remove unavailable reference"
                  }
                  disabled={writeBlocked}
                  onPress={() => {
                    setRefs((old) =>
                      old.filter((item) => refKey(item) !== refKey(ref)),
                    );
                    invalidate();
                  }}
                  style={s.refRemove}
                >
                  <X size={15} color={C.blue} />
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    );
  }
  // Keystrokes, typing presence and draft saves never rebuild the transcript.

  function goPage(way: "older" | "newer" | "latest") {
    follow.current = way !== "newer";
    lastFocus.current = p.focusId || "";
    p.history?.move(way);
  }
  const rows = React.useMemo(
    () =>
      p.messages.map((item, index) => {
        const date = new Date(item.created_at);
        const heading =
          date.toDateString() === new Date().toDateString()
            ? "Today"
            : date.toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
                year: "numeric",
              });
        const first =
          index === 0 ||
          new Date(p.messages[index - 1].created_at).toDateString() !==
            date.toDateString();
        const previous = p.messages[index - 1];
        const grouped =
          !first &&
          item.mine === previous.mine &&
          (item.mine ||
            (item.authorId && item.authorId === previous.authorId)) &&
          date.getTime() - Date.parse(previous.created_at) < 300000;
        const audio = item.file?.mime === "audio/mp4" && !!downloads[item.id];
        const ink = item.mine ? "#ffffff" : dark ? "#b8cce8" : C.muted;
        const receipt = activity.receipts.get(item.id);

        const original = item.reply_id ? byId.get(item.reply_id) : undefined;
        // Older jobs stored their quoted excerpts as text. Keep them inert.
        const legacy =
          !item.reply_id && item.content.startsWith("> ")
            ? item.content.match(/^> ([^:\n]{1,100}): ([\s\S]*?)\n\n([\s\S]+)$/)
            : null;
        const caption = legacy ? legacy[3] : item.content;
        return (
          <View
            key={item.id}
            onLayout={(event) => {
              positions.current.set(item.id, event.nativeEvent.layout.y);
              activity.row(
                item.id,
                event.nativeEvent.layout.y,
                event.nativeEvent.layout.height,
              );
              if (p.focusId === item.id && lastFocus.current !== item.id) {
                lastFocus.current = item.id;
                jump(item.id);
              }
            }}
          >
            <Swipe
              right={
                writeBlocked
                  ? undefined
                  : {
                      label: "Reply",
                      icon: "reply",
                      action: () => replyTo(item.id),
                    }
              }
              left={
                writeBlocked || !p.destinations.length
                  ? undefined
                  : {
                      label: "Forward",
                      icon: "forward",
                      action: () => forwardTo(item.id),
                    }
              }
            >
              <View
                style={[
                  s.messageRow,
                  item.mine && s.ownRow,
                  grouped && { marginTop: -4 },
                ]}
              >
                {first && (
                  <Text
                    style={[
                      s.day,
                      dark && { backgroundColor: "#202b39", color: "#e0e7ef" },
                    ]}
                  >
                    {heading}
                  </Text>
                )}
                <Pressable
                  onLongPress={() => !blocked && setActionId(item.id)}
                  delayLongPress={400}
                  accessibilityLabel={`Message from ${item.author}`}
                  style={[
                    s.bubble,
                    dark && !item.mine && s.incomingDark,
                    item.mine && s.own,
                    item.file && s.hasFile,
                    highlight === item.id && s.highlight,
                  ]}
                >
                  {!!item.forwarded && (
                    <Text style={[s.forwarded, { color: ink }]}>Forwarded</Text>
                  )}
                  {!item.mine && !grouped && (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      {(item.portrait || item.authorId) && (
                        <PersonAvatar
                          person={{
                            id: item.authorId,
                            name: item.author,
                            portrait: item.portrait,
                          }}
                          size={24}
                        />
                      )}
                      <Text style={[s.author, dark && { color: "#82deff" }]}>
                        {item.author}
                      </Text>
                    </View>
                  )}
                  {legacy && (
                    <View
                      style={[
                        s.quote,
                        dark && {
                          backgroundColor: item.mine ? "#104eae" : "#152b46",
                        },
                      ]}
                    >
                      <Text style={[s.quoteAuthor, dark && s.nightLabel]}>
                        {legacy[1]}
                      </Text>
                      <Text
                        numberOfLines={3}
                        style={[s.quoteText, dark && { color: "#e1eeff" }]}
                      >
                        {legacy[2]}
                      </Text>
                    </View>
                  )}
                  {!!item.reply_id && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Jump to original message"
                      onPress={() => jump(item.reply_id!)}
                      style={[
                        s.quote,
                        dark && {
                          backgroundColor: item.mine ? "#104eae" : "#152b46",
                        },
                      ]}
                    >
                      <Text style={[s.quoteAuthor, dark && s.nightLabel]}>
                        {original?.author || "Earlier message"}
                      </Text>
                      <Text
                        numberOfLines={2}
                        style={[s.quoteText, dark && { color: "#e1eeff" }]}
                      >
                        {original?.content ||
                          "Original message is outside the loaded history"}
                      </Text>
                    </Pressable>
                  )}
                  {!!item.file &&
                    (downloads[item.id] &&
                    item.file.mime !== "application/pdf" ? (
                      <MediaCard file={downloads[item.id]} compact />
                    ) : isPhoto(item.file.mime) ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          previews[item.id] === "loading"
                            ? "Loading photo"
                            : previews[item.id] === "failed"
                              ? "Retry photo"
                              : "Load photo"
                        }
                        disabled={blocked || previews[item.id] === "loading"}
                        onPress={() => void getFile(item).catch(() => {})}
                        style={s.photoPlaceholder}
                      >
                        {previews[item.id] === "loading" ? (
                          <ActivityIndicator color={C.blue} />
                        ) : (
                          <Camera size={26} color={C.blue} />
                        )}
                        <Text style={s.attachmentTitle}>
                          {previews[item.id] === "loading"
                            ? "Loading photo…"
                            : previews[item.id] === "failed"
                              ? "Retry photo"
                              : "Load photo"}
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Open attachment ${item.file.name}`}
                        disabled={blocked}
                        onPress={() => void download(item)}
                        style={s.attachment}
                      >
                        <FileText color={C.blue} size={23} />
                        <View style={s.grow}>
                          <Text style={s.attachmentTitle}>
                            {item.file.name}
                          </Text>
                          <Text style={s.hint}>Tap to open attachment</Text>
                        </View>
                      </Pressable>
                    ))}
                  {!!item.content && item.content !== item.file?.name && (
                    <>
                      {audio && (
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "600",
                            color: ink,
                          }}
                        >
                          Transcript
                        </Text>
                      )}
                      <Text style={[s.body, (item.mine || dark) && s.white]}>
                        {caption}
                      </Text>
                    </>
                  )}
                  {!!item.refs?.length && referenceChips(item.refs)}
                  <View style={s.meta}>
                    {prefs.stars.includes(item.id) && (
                      <Star
                        accessibilityLabel="Starred"
                        size={13}
                        fill="#ffcb1c"
                        color={ink}
                      />
                    )}
                    <Text style={[s.time, { color: ink }]}>
                      {date.toLocaleTimeString(undefined, {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </Text>
                    {item.mine && <Ticks receipt={receipt} />}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Message actions ${item.id}`}
                      disabled={blocked}
                      onPress={() => setActionId(item.id)}
                      hitSlop={8}
                      style={s.menu}
                    >
                      <MoreHorizontal size={19} color={ink} />
                    </Pressable>
                  </View>
                </Pressable>
                {!!item.reactions?.length && (
                  <View style={s.reactions}>
                    {item.reactions
                      .filter((r) => r.count > 0)
                      .map((reaction) => (
                        <Pressable
                          key={reaction.emoji}
                          accessibilityRole="button"
                          accessibilityLabel={`${reaction.emoji} reaction, ${reaction.count}${reaction.mine ? ", selected" : ""}`}
                          accessibilityState={{
                            selected: reaction.mine,
                            disabled: writeBlocked,
                          }}
                          disabled={writeBlocked}
                          onPress={() =>
                            void run("Updating reaction", () =>
                              p.react(
                                item.id,
                                reaction.mine ? null : reaction.emoji,
                              ),
                            )
                          }
                          style={[s.reaction, reaction.mine && s.reactionMine]}
                        >
                          <Text>
                            {reaction.emoji} {reaction.count}
                          </Text>
                        </Pressable>
                      ))}
                  </View>
                )}
              </View>
            </Swipe>
          </View>
        );
      }),
    [
      p.messages,
      p.choices,
      p.destinations,
      p.focusId,
      p.openRef,
      p.react,
      p.download,
      byId,
      blocked,
      writeBlocked,
      dark,
      downloads,
      previews,
      highlight,
      prefs.stars,
      activity.receipts,
    ],
  );
  const selectedReceipt = message?.mine
    ? activity.receipts.get(message.id)
    : undefined;
  const feedback = (
    <>
      {!!outbox.warning && (
        <Pressable accessibilityRole="button" onPress={outbox.recover}>
          <Text style={s.error}>{outbox.warning}</Text>
        </Pressable>
      )}
      {!!prefs.warning && <Text style={s.error}>{prefs.warning}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.notice}>
          {notice}
        </Text>
      )}
    </>
  );
  return (
    <View style={s.root}>
      <Wallpaper value={prefs.theme} />
      {!compactHeader && (
        <View style={s.toolbar}>
          <View style={s.grow}>
            <Text style={s.audience} numberOfLines={1}>
              {p.target.kind === "job"
                ? "Company · Job chat"
                : "Participants only"}
              {p.history?.reading ? " · History" : ""}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search messages"
            style={s.tool}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => openTools("Search")}
          >
            <Search color="#D3E6FF" size={19} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Starred messages"
            style={s.tool}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => openTools("Starred")}
          >
            <Star color="#D3E6FF" size={19} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Chat wallpaper"
            style={s.tool}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => openTools("Wallpaper")}
          >
            <Palette color="#D3E6FF" size={20} />
          </Pressable>
        </View>
      )}
      {feedback}
      {p.history?.reading && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Latest messages"
          style={{ alignSelf: "center", padding: 12 }}
          onPress={() => goPage("latest")}
        >
          <Text style={[s.hint, dark && s.white]}>
            Reading earlier messages · Jump to latest ↓
          </Text>
        </Pressable>
      )}
      <ScrollView
        key={p.history?.reading ? "past:" + p.messages[0]?.id : "latest"}
        ref={log}
        style={s.flex}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.messages}
        refreshControl={
          <RefreshControl
            refreshing={p.loading}
            onRefresh={() => void run("Refreshing", p.refresh)}
          />
        }
        onScroll={(event) => {
          const { contentOffset, layoutMeasurement, contentSize } =
            event.nativeEvent;
          activity.resize(layoutMeasurement.height, contentOffset.y);
          follow.current =
            layoutMeasurement.height + contentOffset.y >=
            contentSize.height - 75;
        }}
        scrollEventThrottle={100}
        onLayout={(event) => {
          activity.resize(event.nativeEvent.layout.height);
          // Keep the newest bubble above the keyboard unless reading history.
          if (follow.current) log.current?.scrollToEnd({ animated: false });
        }}
        onContentSizeChange={() => {
          if (
            p.focusId &&
            lastFocus.current !== p.focusId &&
            positions.current.has(p.focusId)
          ) {
            lastFocus.current = p.focusId;
            jump(p.focusId);
          } else if (follow.current)
            log.current?.scrollToEnd({ animated: false });
        }}
      >
        {p.history?.older && (
          <Button
            label="Earlier messages"
            disabled={!!p.history.pending || blocked}
            onPress={() => goPage("older")}
          />
        )}
        {!p.messages.length &&
          !p.loading &&
          !sendingPhoto &&
          !outbox.queue.length && (
            <Text style={[s.empty, dark && s.white]}>No messages yet.</Text>
          )}
        {rows}
        {sendingPhoto && (
          <View style={s.ownRow} testID="pending-photo">
            <View style={[s.bubble, s.own, s.hasFile]}>
              <MediaCard file={sendingPhoto} compact />
              {!!body.trim() && (
                <Text style={[s.body, s.white]}>{body.trim()}</Text>
              )}
              <View
                style={[
                  s.meta,
                  { marginTop: 3, marginRight: 0, marginBottom: 3, gap: 5 },
                ]}
                accessible
                accessibilityLabel="Sending photo"
              >
                <Clock color="#d6e0ed" size={14} />
                <Text style={[s.time, s.white]}>Sending photo…</Text>
              </View>
            </View>
          </View>
        )}
        {p.history?.reading && (
          <Button
            label="Newer messages"
            disabled={!!p.history.pending || blocked}
            onPress={() => goPage("newer")}
          />
        )}
        {!p.history?.reading &&
          outbox.queue.map((q, i) => (
            <View key={q.key} style={s.ownRow}>
              <View style={[s.bubble, s.own]}>
                <Text style={[s.body, s.white]}>{q.draft.body}</Text>
                <View
                  style={s.meta}
                  accessible
                  accessibilityLabel={
                    q.failed ? "Send unconfirmed" : "Waiting to send"
                  }
                  testID="pending-text"
                >
                  <Text style={[s.time, s.white]}>
                    {new Date(q.created_at).toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Text>
                  <Clock color="#d6e0ed" size={14} />
                </View>
              </View>
              {q.failed && i === 0 && (
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={[s.hint, dark && s.white]}>
                    Send unconfirmed. Check this chat before retrying.
                  </Text>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Button
                      label="Remove from queue"
                      disabled={blocked || outbox.network}
                      onPress={() => outbox.resolve(q.key, false)}
                    />
                    <Button
                      label="Retry send"
                      primary
                      disabled={writeBlocked || outbox.network}
                      onPress={() => outbox.resolve(q.key, true)}
                    />
                  </View>
                </View>
              )}
            </View>
          ))}
        {!p.history?.reading && !!activity.label && (
          <TypingBubble dark={dark} />
        )}
      </ScrollView>
      {p.writable ? (
        <View style={s.composer}>
          {!!replyId && (
            <Animated.View
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              style={[s.replyPreview, dark && s.incomingDark]}
            >
              <View style={s.grow}>
                <Text style={[s.quoteAuthor, dark && s.nightLabel]}>
                  Replying to {quoted?.author || "earlier message"}
                </Text>
                <Text numberOfLines={2} style={[s.quoteText, dark && s.white]}>
                  {quoted?.content || "Attachment"}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                disabled={writeBlocked}
                onPress={() => {
                  setReplyId(undefined);
                  invalidate();
                }}
                style={s.icon}
              >
                <X size={18} color={dark ? "#c1d9ff" : C.muted} />
              </Pressable>
            </Animated.View>
          )}
          {file && !sendingPhoto && (
            <View style={s.draftFile}>
              <MediaCard file={file} compact />
              <Button
                label="Discard attachment"
                disabled={writeBlocked}
                onPress={() => {
                  dispose(file);
                  setFile(undefined);
                  invalidate();
                }}
              />
            </View>
          )}
          {!!refs.length && referenceChips(refs, true)}
          <View
            style={{ flexDirection: "row", alignItems: "flex-end", gap: 6 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add attachment"
              disabled={writeBlocked}
              onPress={() => setAdd(true)}
              style={[s.icon, s.float, dark && s.nightComposer]}
            >
              <Plus size={23} color={dark ? "#c1d9ff" : C.muted} />
            </Pressable>
            <View style={[s.composeRow, dark && s.nightComposer]}>
              <TextInput
                ref={input}
                accessibilityLabel={file ? "Message caption" : "Message"}
                placeholder={file ? "Add a caption…" : "Message"}
                placeholderTextColor={dark ? "#b9cfe8" : C.muted}
                value={body}
                onBlur={() => activity.edit(false)}
                onChangeText={(value) => {
                  if (!writeBlocked) activity.edit(!!value.trim());
                  setBody(value);
                  invalidate();
                  const mention = value.match(/(?:^|\s)@([^@\n]*)$/);
                  if (mention && !writeBlocked) {
                    setSearch(mention[1]);
                    setTypedMention(true);
                    setReference(true);
                  }
                }}
                editable={canType}
                multiline
                numberOfLines={1}
                maxLength={limit}
                style={[s.input, dark && s.white]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose reference"
                disabled={writeBlocked}
                onPress={() => {
                  setSearch("");
                  setTypedMention(false);
                  setReference(true);
                }}
                style={s.icon}
              >
                <AtSign size={21} color={dark ? "#c1d9ff" : C.muted} />
              </Pressable>
            </View>
            {!file && !body.trim() && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Attach from camera"
                disabled={writeBlocked}
                onPress={() => setMedia("camera")}
                style={[s.icon, s.float, dark && s.nightComposer]}
              >
                <Camera size={21} color={dark ? "#c1d9ff" : C.muted} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                body.trim() || file || refs.length
                  ? "Send message"
                  : "Record voice note"
              }
              disabled={writeBlocked}
              onPress={() =>
                body.trim() || file || refs.length
                  ? void send()
                  : setMedia("voice")
              }
              style={[s.send, writeBlocked && s.disabled]}
            >
              {busy === "Sending" ? (
                <ActivityIndicator color="#fff" />
              ) : body.trim() || file || refs.length ? (
                <Send size={19} color="#fff" />
              ) : (
                <Mic size={21} color="#fff" />
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <Text style={s.readOnly}>
          View only · You cannot post or react in this conversation.
        </Text>
      )}
      {tools && (
        <Sheet
          title={tools === "Wallpaper" ? "Chat wallpaper" : "Find in chat"}
          close={() => openTools(null)}
        >
          {tools === "Wallpaper" ? (
            <>
              <Text style={s.hint}>For this conversation on this device</Text>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Conversation sounds"
                accessibilityState={{ checked: !muted }}
                disabled={!prefs.ready}
                onPress={() => prefs.save({ muted: !muted })}
                style={{
                  minHeight: 48,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <Text style={s.body}>Conversation sounds</Text>
                <Text style={{ color: C.blue, fontWeight: "600" }}>
                  {muted ? "Off" : "On"}
                </Text>
              </Pressable>
              <Text style={s.hint}>
                Plays for new messages in this chat. Phone notifications are
                separate.
                {Platform.OS === "android"
                  ? " Uses media volume, including when the ringer is silent."
                  : ""}
              </Text>
              {prefs.ready && (
                <WallpaperChoices
                  value={prefs.theme}
                  onChange={(theme) => {
                    prefs.save({ theme });
                    openTools(null);
                  }}
                />
              )}
            </>
          ) : (
            <>
              {p.messages.length === 100 && (
                <Text style={s.hint}>Searching this page of messages</Text>
              )}
              <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                {(["Search", "Starred", "Media"] as const).map((mode) => (
                  <Button
                    key={mode}
                    primary={tools === mode}
                    label={mode}
                    onPress={() => openTools(mode)}
                  />
                ))}
              </View>
              <TextInput
                style={[
                  s.input,
                  {
                    flex: undefined,
                    backgroundColor: "#eef2f7",
                    borderRadius: 14,
                    paddingHorizontal: 14,
                  },
                ]}
                placeholder="Find in loaded messages"
                placeholderTextColor={C.muted}
                accessibilityLabel="Find in loaded messages"
                value={query}
                onChangeText={find}
              />
              {(() => {
                const matches = p.messages
                  .filter(
                    (m) =>
                      (tools !== "Starred" || prefs.stars.includes(m.id)) &&
                      (tools !== "Media" || m.file) &&
                      [m.author, m.content, m.file?.name]
                        .join(" ")
                        .toLowerCase()
                        .includes(query.toLowerCase().trim()),
                  )
                  .reverse();
                return matches.length ? (
                  matches.map((m) => (
                    <Pressable
                      style={s.destination}
                      accessibilityRole="button"
                      key={m.id}
                      onPress={() => {
                        openTools(null);
                        jump(m.id);
                      }}
                    >
                      <View style={s.grow}>
                        <Text style={s.destinationTitle}>{m.author}</Text>
                        <Text numberOfLines={2} style={s.hint}>
                          {m.content || m.file?.name}
                        </Text>
                      </View>
                      <ChevronRight size={18} color={C.blue} />
                    </Pressable>
                  ))
                ) : (
                  <Text style={s.hint}>No matches in the loaded messages.</Text>
                );
              })()}
            </>
          )}
        </Sheet>
      )}
      {actionId && (
        <Sheet
          title="Message actions"
          busy={!!busy}
          close={() => setActionId(null)}
        >
          {message ? (
            <>
              {p.writable && (
                <View style={s.emojiRow}>
                  {emojis.map((emoji) => {
                    const mine = message.reactions?.some(
                      (r) => r.emoji === emoji && r.mine,
                    );
                    return (
                      <Pressable
                        key={emoji}
                        accessibilityRole="button"
                        accessibilityLabel={`React ${emoji}`}
                        accessibilityState={{
                          selected: !!mine,
                          disabled: writeBlocked,
                        }}
                        disabled={writeBlocked}
                        onPress={() =>
                          void run("Updating reaction", async () => {
                            await p.react(message.id, mine ? null : emoji);
                            if (mounted.current) setActionId(null);
                          })
                        }
                        style={[s.emoji, mine && s.reactionMine]}
                      >
                        <Text style={s.emojiText}>{emoji}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <Text style={s.hint}>
                {message.author} ·{" "}
                {new Date(message.created_at).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </Text>
              {message.mine && (
                <Text style={s.status}>
                  {selectedReceipt && selectedReceipt.total > 1
                    ? `Delivered to ${selectedReceipt.delivered} of ${selectedReceipt.total} · Seen by ${selectedReceipt.seen} of ${selectedReceipt.total}`
                    : receiptLabel(selectedReceipt)}
                </Text>
              )}
              <Text
                selectable
                numberOfLines={expanded ? undefined : 4}
                style={s.body}
              >
                {message.content || message.file?.name}
              </Text>
              {message.content.length > 110 && (
                <Button
                  label={expanded ? "Show less" : "Read full message"}
                  onPress={() => expand(!expanded)}
                />
              )}
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                {!!message.content && (
                  <Button
                    label="Copy text"
                    disabled={blocked}
                    onPress={() => {
                      Clipboard.setString(message.content);
                      setActionId(null);
                      setNotice("Copied");
                    }}
                  />
                )}
                <Button
                  label={
                    prefs.stars.includes(message.id)
                      ? "Unstar message"
                      : "Star message"
                  }
                  disabled={blocked || !prefs.ready}
                  onPress={() => {
                    prefs.toggleStar(message.id);
                    setActionId(null);
                  }}
                />
              </View>
              {p.writable && (
                <>
                  <Button
                    label="Reply to message"
                    disabled={writeBlocked}
                    onPress={() => replyTo(message.id)}
                  />
                  <Button
                    label="Forward message"
                    disabled={
                      writeBlocked ||
                      !p.destinations.some(
                        (d) => d.kind !== p.target.kind || d.id !== p.target.id,
                      )
                    }
                    onPress={() => forwardTo(message.id)}
                  />
                  {p.prepareOrder &&
                    !message.forwarded &&
                    !!message.content.trim() && (
                      <Button
                        label="Prepare order"
                        disabled={writeBlocked}
                        onPress={() => {
                          setActionId(null);
                          p.prepareOrder?.(message.content);
                        }}
                      />
                    )}
                  {p.createTask &&
                    !message.forwarded &&
                    !!message.content.trim() && (
                      <Button
                        label="Create task from message"
                        disabled={writeBlocked}
                        onPress={() => {
                          setActionId(null);
                          p.createTask?.(message.content);
                        }}
                      />
                    )}
                </>
              )}
              {p.openJob && (
                <View
                  style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}
                >
                  {(["Overview", "Tasks", "Materials"] as const).map(
                    (section) => (
                      <Button
                        key={section}
                        disabled={blocked}
                        label={section === "Overview" ? "View job" : section}
                        onPress={() => {
                          setActionId(null);
                          p.openJob?.(section);
                        }}
                      />
                    ),
                  )}
                </View>
              )}
              {message.file && (
                <Button
                  label="Open message attachment"
                  disabled={blocked}
                  onPress={() => {
                    setActionId(null);
                    void download(message);
                  }}
                />
              )}
            </>
          ) : (
            <Text style={s.hint}>This message is no longer available.</Text>
          )}
          {feedback}
        </Sheet>
      )}
      {add && (
        <Sheet title="Add to chat" close={() => setAdd(false)}>
          {(
            [
              ["photo", "Choose photo"],
              ["camera", "Take photo"],
              ["file", "Choose file"],
              ["voice", "Record voice note"],
            ] as const
          ).map(([mode, label]) => (
            <Button
              key={mode}
              label={label}
              disabled={writeBlocked}
              onPress={() => {
                setAdd(false);
                setMedia(mode);
              }}
            />
          ))}
        </Sheet>
      )}
      {media && (
        <MediaPicker
          mode={media}
          onClose={() => setMedia(null)}
          onPick={(next, transcript) => {
            if (!mounted.current || !p.writable || p.disabled) {
              cleanupMedia(next);
              if (mounted.current) setMedia(null);
              return;
            }
            if (file && file.uri !== next.uri) dispose(file);
            owned.current.set(next.uri, next);
            setFile(next);
            if (transcript)
              setBody((old) => {
                const remaining = Math.max(
                  0,
                  limit - old.length - (old ? 1 : 0),
                );
                return remaining
                  ? (old ? old + "\n" : "") + transcript.slice(0, remaining)
                  : old;
              });
            setMedia(null);
            invalidate();
          }}
        />
      )}
      {reference && (
        <Sheet
          title="Choose reference"
          close={() => {
            setReference(false);
            setTypedMention(false);
          }}
        >
          <Text style={s.hint}>
            Reference labels are shown only to recipients with access.
          </Text>
          <TextInput
            accessibilityLabel="Search references"
            value={search}
            onChangeText={setSearch}
            placeholder="Search people, jobs or records"
            placeholderTextColor={C.muted}
            style={s.search}
          />
          {choices.map((choice) => (
            <Pressable
              key={refKey(choice)}
              accessibilityRole="button"
              accessibilityLabel={`Select reference ${choice.label}`}
              disabled={writeBlocked}
              onPress={() => pickRef(choice)}
              style={s.destination}
            >
              <View style={s.grow}>
                <Text style={s.destinationTitle}>{choice.label}</Text>
                <Text style={s.hint}>{choice.hint}</Text>
              </View>
              <ChevronRight size={18} color={C.blue} />
            </Pressable>
          ))}
          {!choices.length && (
            <Text style={s.hint}>No available references match.</Text>
          )}
        </Sheet>
      )}
      {forwardId && (
        <Sheet
          title="Forward message"
          busy={!!busy}
          close={() => {
            setForwardId(null);
            setDestination(null);
            forwardKey.current = null;
          }}
        >
          {!forwardMessage ? (
            <Text style={s.hint}>This message is no longer available.</Text>
          ) : destination ? (
            <>
              <Text style={s.destinationTitle}>{destination.label}</Text>
              <Text style={s.hint}>
                {destination.kind === "job"
                  ? "Company job chat"
                  : "Participants only"}
              </Text>
              <Text numberOfLines={6} style={s.body}>
                {forwardMessage.content || forwardMessage.file?.name}
              </Text>
              <Button
                label={
                  busy === "Forwarding" ? "Forwarding…" : "Confirm forward"
                }
                primary
                disabled={writeBlocked}
                onPress={() => void forward()}
              />
              <Button
                label="Choose another destination"
                disabled={!!busy}
                onPress={() => setDestination(null)}
              />
            </>
          ) : (
            <>
              <TextInput
                accessibilityLabel="Search forwarding destinations"
                value={search}
                onChangeText={setSearch}
                placeholder="Search writable conversations"
                placeholderTextColor={C.muted}
                style={s.search}
              />
              {destinations.map((item) => (
                <Pressable
                  key={`${item.kind}:${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Forward to ${item.label}`}
                  disabled={writeBlocked}
                  onPress={() => {
                    setDestination(item);
                    forwardKey.current = null;
                  }}
                  style={s.destination}
                >
                  <View style={s.grow}>
                    <Text style={s.destinationTitle}>{item.label}</Text>
                    <Text style={s.hint}>{item.hint}</Text>
                  </View>
                  <ChevronRight size={18} color={C.blue} />
                </Pressable>
              ))}
              {!destinations.length && (
                <Text style={s.hint}>No writable destinations match.</Text>
              )}
            </>
          )}
          {feedback}
        </Sheet>
      )}
      {preview && (
        <Sheet title="Attachment" close={() => setPreview(null)}>
          <MediaCard file={preview} />
          <Text style={s.hint}>{preview.name}</Text>
        </Sheet>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  tool: {
    height: 34,
    width: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  nightComposer: {
    backgroundColor: "rgba(43,52,65,0.88)",
    borderColor: "#4c5664",
    borderTopColor: "#67717f",
  },
  nightLabel: { color: "#88e6ff" },
  incomingDark: { backgroundColor: "#26303e", borderColor: "#313d4e" },
  receipt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    marginLeft: 3,
  },

  status: { fontSize: 13, fontWeight: "600", color: "#0759c5" },
  toolbar: {
    backgroundColor: "#12233F",
    paddingLeft: 16,
    paddingRight: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  audience: {
    color: "#BCD1E9",
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "500",
  },
  typingBubble: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 19,
    borderBottomLeftRadius: 5,
    maxWidth: "94%",
  },
  root: { flex: 1, backgroundColor: "#f5f7fa" },
  flex: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted },
  messages: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 9,
  },
  empty: { textAlign: "center", padding: 24, fontSize: 13, color: C.muted },
  day: {
    alignSelf: "center",
    color: "#3a4351",
    backgroundColor: "#ffffffed",
    borderRadius: 10,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 4,
    fontSize: 11,
    fontWeight: "500",
    letterSpacing: 0.2,
    marginTop: 3,
    marginBottom: 10,
  },
  messageRow: { alignItems: "flex-start" },
  hasFile: { width: "90%" },
  menu: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
  },
  ownRow: { alignItems: "flex-end" },
  bubble: {
    maxWidth: "87%",
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 2,
    backgroundColor: "#f1f6ff",
    borderRadius: 18,
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    borderColor: "#e8edf3",
    gap: 4,
    shadowColor: "#24364f",
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    shadowOpacity: 0.025,
    elevation: 1,
  },
  own: {
    backgroundColor: "#134789",
    borderColor: "#134789",
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 6,
    shadowOpacity: 0,
    elevation: 0,
  },
  highlight: { borderWidth: 2, borderColor: C.blue },
  author: { fontSize: 12, lineHeight: 17, fontWeight: "600", color: "#3e668e" },
  body: { fontSize: 16, lineHeight: 22, color: C.navy },
  forwarded: { fontSize: 11, fontStyle: "italic", color: C.muted },
  quote: {
    borderColor: "#8eb7e4",
    backgroundColor: "#f5f8fc",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    minHeight: 44,
    gap: 2,
  },
  quoteAuthor: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "600",
    color: "#446b96",
    marginBottom: 1,
  },
  quoteText: { fontSize: 12, lineHeight: 18, color: C.muted },
  meta: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    justifyContent: "flex-end",
    marginTop: -5,
    marginBottom: -2,
    marginRight: -7,
  },
  time: { fontSize: 11, lineHeight: 14, fontWeight: "400", color: C.muted },
  icon: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
  },
  photoPlaceholder: {
    height: 196,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    backgroundColor: "#e8eef8",
  },
  attachment: {
    padding: 8,
    minHeight: 58,
    borderRadius: 13,
    backgroundColor: "#f2f6fc",
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  attachmentTitle: { fontSize: 13, fontWeight: "600", color: C.blue },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 5 },
  reaction: {
    minHeight: 44,
    paddingHorizontal: 11,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#e1e8f1",
    backgroundColor: "#fff",
  },
  reactionMine: { borderColor: "#8db6e8", backgroundColor: "#edf5ff" },
  composer: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
    backgroundColor: "transparent",
    gap: 7,
  },
  float: { backgroundColor: "#edf4ff", borderWidth: 1, borderColor: "#d5e3f7" },
  composeRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 0,
    paddingLeft: 12,
    borderRadius: 28,
    backgroundColor: "#edf4ff",
    borderWidth: 1,
    borderColor: "#d5e3f7",
    shadowColor: "#24364f",
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 12,
    shadowOpacity: 0.07,
    elevation: 3,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    maxHeight: 104,
    paddingHorizontal: 2,
    paddingVertical: 11,
    fontSize: 16,
    lineHeight: 22,
    color: C.navy,
    textAlignVertical: "top",
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#075be3",
  },
  replyPreview: {
    flexDirection: "row",
    alignItems: "center",
    borderColor: "#8eb7e4",
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingLeft: 12,
    paddingVertical: 4,
    marginHorizontal: 6,
  },
  draftFile: {
    maxHeight: 150,
    gap: 5,
    padding: 8,
    borderRadius: 14,
    backgroundColor: "#fff",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  refChip: {
    flexDirection: "row",
    maxWidth: "100%",
    alignItems: "center",
    backgroundColor: "#f0f6ff",
    borderWidth: 1,
    borderColor: "#d8e5f6",
    borderRadius: 13,
  },
  refOpen: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: "center",
    flexShrink: 1,
  },
  refLabel: { fontSize: 12, color: C.blue, fontWeight: "600" },
  refRemove: {
    width: 44,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  readOnly: {
    padding: 12,
    marginHorizontal: 10,
    marginBottom: 10,
    borderRadius: 18,
    color: C.muted,
    fontSize: 12,
    backgroundColor: "#fff",
  },
  error: {
    color: C.red,
    fontSize: 13,
    lineHeight: 19,
    padding: 10,
    backgroundColor: "#ffffff",
  },
  notice: {
    color: C.blue,
    backgroundColor: "white",
    fontSize: 12,
    lineHeight: 18,
    padding: 8,
  },
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(12,23,41,0.5)",
  },
  sheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: "#fff",
    paddingBottom: 25,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 17,
    paddingTop: 10,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  sheetTitle: { flex: 1, fontSize: 19, fontWeight: "700", color: C.navy },
  sheetContent: { padding: 16, gap: 12 },
  button: {
    minHeight: 44,
    padding: 11,
    borderRadius: 10,
    backgroundColor: "#eaf1ff",
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontSize: 13, fontWeight: "600", color: C.blue },
  primary: { backgroundColor: C.blue },
  white: { color: "#fff" },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  emojiRow: { flexDirection: "row", flexWrap: "wrap", gap: 3 },
  emoji: {
    minWidth: 43,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "transparent",
  },
  emojiText: { fontSize: 25 },
  search: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 11,
    padding: 11,
    fontSize: 16,
    color: C.navy,
  },
  destination: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  destinationTitle: { fontSize: 14, fontWeight: "600", color: C.navy },
});
