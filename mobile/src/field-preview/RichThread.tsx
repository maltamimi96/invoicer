import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { PrivateSheet } from "./ScreenSafety";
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
  return (
    <PrivateSheet
      visible
      transparent
      animationType="slide"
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
  return <Thread key={`${props.target.kind}:${props.target.id}`} {...props} />;
}
function Thread(p: RichProps) {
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
  const [review, setReview] = useState(false),
    [forwardId, setForwardId] = useState<string | null>(null),
    [destination, setDestination] = useState<Destination | null>(null),
    [preview, setPreview] = useState<LocalMedia | null>(null),
    [downloads, setDownloads] = useState<Record<string, LocalMedia>>({});
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [highlight, setHighlight] = useState<string | null>(null);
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
  const dirty = !!(body.trim() || replyId || refs.length || file || forwardId);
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
  // Fetch only small, recent previews, serially. Private originals and larger
  // attachments stay on demand. A denied preview never blocks text chat.
  const recent = p.messages
    .slice(-10)
    .filter(
      (m) =>
        m.file &&
        m.file.mime !== "application/pdf" &&
        m.file.bytes <= 2 * 1024 * 1024,
    )
    .slice(-3);
  const previewKey = recent.map((m) => m.id).join("/");
  const pendingFiles = useRef(new Map<string, Promise<LocalMedia>>());
  function getFile(item: Message) {
    const pending = pendingFiles.current.get(item.id);
    if (pending) return pending;
    const work = p
      .download(item.file!)
      .then((value) => {
        if (!mounted.current) {
          cleanupMedia(value);
          throw Error("CLOSED");
        }
        owned.current.set(value.uri, value);
        setDownloads((old) => ({ ...old, [item.id]: value }));
        return value;
      })
      .finally(() => pendingFiles.current.delete(item.id));
    pendingFiles.current.set(item.id, work);
    return work;
  }
  useEffect(() => {
    if (p.disabled || p.loading) return;
    let current = true;
    async function loadRecent() {
      for (const item of recent) {
        if (!current) return;
        if (!downloads[item.id]) await getFile(item).catch(() => {});
      }
    }
    void loadRecent();
    return () => {
      current = false;
    };
  }, [previewKey, p.disabled, p.loading]);
  const blocked = p.disabled || p.loading || !!busy,
    writeBlocked = blocked || !p.writable;
  const limit = p.target.kind === "job" ? 2000 : 10000;
  const message = p.messages.find((item) => item.id === actionId),
    forwardMessage = p.messages.find((item) => item.id === forwardId),
    quoted = p.messages.find((item) => item.id === replyId);
  const choices = p.choices.filter((choice) =>
    `${choice.label} ${choice.hint}`
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  );
  const destinations = p.destinations.filter(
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
      setReview(false);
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
    setReview(false);
  }
  function pickRef(choice: Choice) {
    if (writeBlocked) return;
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
    const draft = payload(),
      signature = JSON.stringify(draft);
    if (sendKey.current?.signature !== signature)
      sendKey.current = { signature, key: p.requestId() };
    const key = sendKey.current.key;
    await run("Sending", async () => {
      await p.send(draft, key);
      if (!mounted.current) return;
      if (file) dispose(file);
      setBody("");
      setFile(undefined);
      setReplyId(undefined);
      setRefs([]);
      setReview(false);
      sendKey.current = null;
      follow.current = true;
      setNotice("Message sent.");
    });
  }
  function beginSend() {
    if (!canSend) return;
    if (p.target.kind === "job") setReview(true);
    else void send();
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
  const feedback = (
    <>
      {!!busy && (
        <Text accessibilityLiveRegion="polite" style={s.notice}>
          {busy}…
        </Text>
      )}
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
      {feedback}
      <ScrollView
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
          follow.current =
            layoutMeasurement.height + contentOffset.y >=
            contentSize.height - 75;
        }}
        scrollEventThrottle={100}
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
        {!p.messages.length && !p.loading && (
          <Text style={s.empty}>No messages yet.</Text>
        )}
        {p.messages.map((item, index) => {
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
          const audio = item.file?.mime === "audio/mp4" && !!downloads[item.id];
          const lightInk = audio && item.mine;
          const ink = lightInk ? "#d6e2f5" : C.muted;
          const original = p.messages.find((m) => m.id === item.reply_id);
          // Older jobs stored their quoted excerpts as text. Keep them inert.
          const legacy =
            !item.reply_id && item.content.startsWith("> ")
              ? item.content.match(
                  /^> ([^:\n]{1,100}): ([\s\S]*?)\n\n([\s\S]+)$/,
                )
              : null;
          const caption = legacy ? legacy[3] : item.content;
          return (
            <View
              key={item.id}
              onLayout={(event) => {
                positions.current.set(item.id, event.nativeEvent.layout.y);
                if (p.focusId === item.id && lastFocus.current !== item.id) {
                  lastFocus.current = item.id;
                  jump(item.id);
                }
              }}
              style={[s.messageRow, item.mine && s.ownRow]}
            >
              {first && <Text style={s.day}>{heading}</Text>}
              <Pressable
                onLongPress={() => !blocked && setActionId(item.id)}
                delayLongPress={400}
                accessibilityLabel={`Message from ${item.author}`}
                style={[
                  s.bubble,
                  item.mine && s.own,
                  item.file && s.hasFile,
                  lightInk && s.voice,
                  highlight === item.id && s.highlight,
                ]}
              >
                {!!item.forwarded && (
                  <Text style={[s.forwarded, { color: ink }]}>Forwarded</Text>
                )}
                {!item.mine && <Text style={s.author}>{item.author}</Text>}
                {legacy && (
                  <View style={s.quote}>
                    <Text style={s.quoteAuthor}>{legacy[1]}</Text>
                    <Text numberOfLines={3} style={s.quoteText}>
                      {legacy[2]}
                    </Text>
                  </View>
                )}
                {!!item.reply_id && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Jump to original message"
                    onPress={() => jump(item.reply_id!)}
                    style={s.quote}
                  >
                    <Text style={s.quoteAuthor}>
                      {original?.author || "Earlier message"}
                    </Text>
                    <Text numberOfLines={2} style={s.quoteText}>
                      {original?.content ||
                        "Original message is outside the loaded history"}
                    </Text>
                  </Pressable>
                )}
                {!!item.file &&
                  (downloads[item.id] &&
                  item.file.mime !== "application/pdf" ? (
                    <MediaCard file={downloads[item.id]} compact />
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
                        <Text style={s.attachmentTitle}>{item.file.name}</Text>
                        <Text style={s.hint}>Tap to open attachment</Text>
                      </View>
                    </Pressable>
                  ))}
                {!!item.content && item.content !== item.file?.name && (
                  <>
                    {audio && (
                      <Text
                        style={{ fontSize: 12, fontWeight: "600", color: ink }}
                      >
                        Transcript
                      </Text>
                    )}
                    <Text style={[s.body, lightInk && { color: "white" }]}>
                      {caption}
                    </Text>
                  </>
                )}
                {!!item.refs?.length && referenceChips(item.refs)}
                <View style={s.meta}>
                  <Text style={[s.time, { color: ink }]}>
                    {date.toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Message actions ${item.id}`}
                    disabled={blocked}
                    onPress={() => setActionId(item.id)}
                    hitSlop={6}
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
          );
        })}
      </ScrollView>
      {p.writable ? (
        <View style={s.composer}>
          {!!replyId && (
            <View style={s.replyPreview}>
              <View style={s.grow}>
                <Text style={s.quoteAuthor}>
                  Replying to {quoted?.author || "earlier message"}
                </Text>
                <Text numberOfLines={2} style={s.quoteText}>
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
                <X size={18} color={C.muted} />
              </Pressable>
            </View>
          )}
          {file && (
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
          <View style={s.composeRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add attachment"
              disabled={writeBlocked}
              onPress={() => setAdd(true)}
              style={s.icon}
            >
              <Plus size={24} color={C.navy} />
            </Pressable>
            <TextInput
              ref={input}
              accessibilityLabel={file ? "Message caption" : "Message"}
              placeholder={file ? "Add a caption…" : "Message"}
              placeholderTextColor={C.muted}
              value={body}
              onChangeText={(value) => {
                setBody(value);
                invalidate();
                const mention = value.match(/(?:^|\s)@([^@\n]*)$/);
                if (mention) {
                  setSearch(mention[1]);
                  setTypedMention(true);
                  setReference(true);
                }
              }}
              editable={!writeBlocked}
              multiline
              maxLength={limit}
              style={s.input}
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
              <AtSign size={21} color={C.blue} />
            </Pressable>
            {!file && !body.trim() && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Attach from camera"
                disabled={writeBlocked}
                onPress={() => setMedia("camera")}
                style={s.icon}
              >
                <Camera size={21} color={C.muted} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                body.trim() || file || refs.length
                  ? p.target.kind === "job"
                    ? "Review message"
                    : "Send message"
                  : "Record voice note"
              }
              disabled={writeBlocked}
              onPress={() =>
                body.trim() || file || refs.length
                  ? beginSend()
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
              <Text numberOfLines={4} style={s.body}>
                {message.content || message.file?.name}
              </Text>
              {p.writable && (
                <>
                  <Button
                    label="Reply to message"
                    disabled={writeBlocked}
                    onPress={() => {
                      setReplyId(message.id);
                      setActionId(null);
                      invalidate();
                      input.current?.focus();
                    }}
                  />
                  <Button
                    label="Forward message"
                    disabled={
                      writeBlocked ||
                      !p.destinations.some(
                        (d) => d.kind !== p.target.kind || d.id !== p.target.id,
                      )
                    }
                    onPress={() => {
                      setForwardId(message.id);
                      setDestination(null);
                      forwardKey.current = null;
                      setActionId(null);
                      setSearch("");
                    }}
                  />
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
      {review && (
        <Sheet
          title="Review company update"
          busy={!!busy}
          close={() => setReview(false)}
        >
          <Text style={s.warning}>
            This update is visible across the company. Do not include
            confidential information.
          </Text>
          <Text style={s.body}>{payload().body}</Text>
          {file && <MediaCard file={file} compact />}
          {referenceChips(refs)}
          <Button
            label={busy === "Sending" ? "Posting…" : "Confirm & post"}
            primary
            disabled={!canSend}
            onPress={() => void send()}
          />
          <Button
            label="Keep editing"
            disabled={!!busy}
            onPress={() => setReview(false)}
          />
          {feedback}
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
              <Text style={s.warning}>
                Forward to {destination.label}?{" "}
                {destination.kind === "job"
                  ? "This destination is company-visible."
                  : "This destination has its own participants."}
              </Text>
              <Text numberOfLines={8} style={s.body}>
                {forwardMessage.content || forwardMessage.file?.name}
              </Text>
              <Text style={s.hint}>
                The message will be marked as forwarded. Referenced records
                still require access.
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
  root: { flex: 1, backgroundColor: C.light },
  flex: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  hint: { fontSize: 12, lineHeight: 18, color: C.muted },
  messages: { padding: 12, gap: 13 },
  empty: { textAlign: "center", padding: 24, fontSize: 13, color: C.muted },
  day: {
    alignSelf: "center",
    color: C.muted,
    backgroundColor: "#fff",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 12,
    overflow: "hidden",
  },
  messageRow: { alignItems: "flex-start" },
  hasFile: { width: "88%" },
  voice: { backgroundColor: C.navy, borderColor: C.navy },
  menu: {
    width: 36,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  ownRow: { alignItems: "flex-end" },
  bubble: {
    maxWidth: "94%",
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 1,
    backgroundColor: "#fff",
    borderRadius: 16,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: C.line,
    gap: 6,
  },
  own: {
    backgroundColor: "#dceaff",
    borderColor: "#dceaff",
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 4,
  },
  highlight: { borderWidth: 2, borderColor: C.blue },
  author: { fontSize: 13, fontWeight: "700", color: "#b32510" },
  body: { fontSize: 14, lineHeight: 22, color: C.navy },
  forwarded: { fontSize: 11, fontStyle: "italic", color: C.muted },
  quote: {
    borderLeftWidth: 3,
    borderColor: C.blue,
    backgroundColor: "#f3f7ff",
    borderRadius: 7,
    padding: 8,
    minHeight: 44,
  },
  quoteAuthor: {
    fontSize: 11,
    fontWeight: "700",
    color: C.blue,
    marginBottom: 3,
  },
  quoteText: { fontSize: 12, lineHeight: 18, color: C.muted },
  meta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    justifyContent: "flex-end",
    marginTop: -4,
  },
  time: { fontSize: 11, color: C.muted },
  icon: {
    width: 40,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  attachment: {
    padding: 8,
    minHeight: 58,
    borderRadius: 10,
    backgroundColor: "#edf3ff",
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  attachmentTitle: { fontSize: 13, fontWeight: "600", color: C.blue },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 4 },
  reaction: {
    minHeight: 38,
    paddingHorizontal: 9,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: "#fff",
  },
  reactionMine: { borderColor: C.blue, backgroundColor: "#eaf1ff" },
  composer: {
    padding: 8,
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderColor: C.line,
    gap: 6,
  },
  composeRow: { flexDirection: "row", alignItems: "flex-end", gap: 3 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    maxHeight: 112,
    borderRadius: 18,
    backgroundColor: C.light,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: C.navy,
    textAlignVertical: "top",
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.navy,
  },
  replyPreview: {
    flexDirection: "row",
    alignItems: "center",
    borderLeftWidth: 3,
    borderColor: C.blue,
    backgroundColor: "#edf3ff",
    paddingLeft: 9,
  },
  draftFile: { maxHeight: 150, gap: 5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  refChip: {
    flexDirection: "row",
    maxWidth: "100%",
    alignItems: "center",
    backgroundColor: "#eaf1ff",
    borderWidth: 1,
    borderColor: "#c9daf6",
    borderRadius: 10,
  },
  refOpen: {
    minHeight: 38,
    paddingHorizontal: 9,
    justifyContent: "center",
    flexShrink: 1,
  },
  refLabel: { fontSize: 12, color: C.blue, fontWeight: "600" },
  refRemove: {
    width: 34,
    minHeight: 38,
    justifyContent: "center",
    alignItems: "center",
  },
  readOnly: {
    padding: 13,
    color: C.muted,
    fontSize: 12,
    backgroundColor: "#fff",
  },
  error: {
    color: C.red,
    fontSize: 13,
    lineHeight: 19,
    padding: 10,
    backgroundColor: "#fff0eb",
  },
  notice: { color: C.blue, fontSize: 12, lineHeight: 18, padding: 8 },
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
  warning: {
    color: C.navy,
    fontSize: 14,
    lineHeight: 21,
    padding: 12,
    backgroundColor: "#fff0eb",
    borderLeftWidth: 3,
    borderColor: C.red,
    borderRadius: 7,
  },
});
