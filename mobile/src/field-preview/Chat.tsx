import React, { useRef } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowUp,
  BriefcaseBusiness,
  ChevronRight,
  Reply,
  ThumbsUp,
  X,
} from "lucide-react-native";

type Actor = "Me";
export type Message = {
  id: string;
  author: Actor;
  text: string;
  time: string;
  reply?: { author: Actor; text: string };
  likes: Actor[];
};
export type Draft = { text: string; replyId: string | null };
type Props = {
  number: string;
  status: string;
  date: string;
  onJob: () => void;
  messages: Message[];
  setMessages: (change: (old: Message[]) => Message[]) => void;
  draft: Draft;
  updateDraft: (change: Partial<Draft>) => void;
};
const colors = {
  navy: "#162339",
  blue: "#2459bd",
  red: "#c03924",
  light: "#f3f6fa",
  muted: "#586b82",
  line: "#dfe6ef",
};
export default function Chat({
  number,
  status,
  date,
  onJob,
  messages,
  setMessages,
  draft,
  updateDraft,
}: Props) {
  const actor: Actor = "Me";
  const list = useRef<FlatList<Message>>(null);
  const input = useRef<TextInput>(null);
  const counter = useRef(0);

  const replying = messages.find((message) => message.id === draft.replyId);
  const followLatest = useRef(true);
  function send() {
    const text = draft.text.trim();
    if (!text) return;
    const now = new Date();
    const message: Message = {
      id: `local-${Date.now()}-${++counter.current}`,
      author: actor,
      text,
      time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
      likes: [],
      ...(replying
        ? { reply: { author: replying.author, text: replying.text } }
        : {}),
    };
    followLatest.current = true;
    setMessages((previous) => [...previous, message]);
    updateDraft({ text: "", replyId: null });
  }
  function react(id: string) {
    setMessages((previous) =>
      previous.map((message) =>
        message.id !== id
          ? message
          : {
              ...message,
              likes: message.likes.includes(actor)
                ? message.likes.filter((person) => person !== actor)
                : [...message.likes, actor],
            },
      ),
    );
  }
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.jobIcon}>
          <BriefcaseBusiness size={23} color="#fff" />
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{number}</Text>
          <Text style={styles.subtitle}>{status}</Text>
        </View>
        <View style={styles.demo}>
          <Text style={styles.demoText}>PRIVATE</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View job"
        onPress={onJob}
        style={({ pressed }) => [styles.jobLink, pressed && styles.pressed]}
      >
        <BriefcaseBusiness size={16} color={colors.blue} />
        <Text style={styles.address}>{date}</Text>
        <Text style={styles.jobLinkLabel}>View job</Text>
        <ChevronRight size={17} color={colors.blue} />
      </Pressable>
      <FlatList
        ref={list}
        style={styles.list}
        contentContainerStyle={styles.messages}
        data={messages}
        keyExtractor={(message) => message.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onContentSizeChange={() => {
          if (!followLatest.current || !messages.length) return;
          followLatest.current = false;
          list.current?.scrollToEnd({ animated: false });
        }}
        ListHeaderComponent={
          <View style={styles.day}>
            <Text style={styles.dayText}>
              Private notes · Cleared on reload
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const own = item.author === actor;
          const liked = item.likes.includes(actor);
          return (
            <View style={[styles.messageRow, own && styles.ownRow]}>
              <View style={[styles.bubble, own && styles.ownBubble]}>
                <Text style={[styles.author, own && styles.ownAuthor]}>
                  {item.author}
                </Text>
                {item.reply && (
                  <View style={styles.quote}>
                    <Text style={styles.quoteAuthor}>{item.reply.author}</Text>
                    <Text style={styles.quoteText} numberOfLines={3}>
                      {item.reply.text}
                    </Text>
                  </View>
                )}
                <Text selectable style={styles.messageText}>
                  {item.text}
                </Text>
                <View style={styles.messageFooter}>
                  <Text style={styles.time}>{item.time}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Reply to ${item.author}: ${item.text}`}
                    onPress={() => {
                      updateDraft({ replyId: item.id });
                      input.current?.focus();
                    }}
                    style={({ pressed }) => [
                      styles.messageAction,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Reply size={16} color={colors.muted} />
                    <Text style={styles.actionLabel}>Reply</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${liked ? "Remove reaction from" : "React to"} ${item.author}: ${item.text}`}
                    accessibilityState={{ selected: liked }}
                    onPress={() => react(item.id)}
                    style={({ pressed }) => [
                      styles.messageAction,
                      liked && styles.liked,
                      pressed && styles.pressed,
                    ]}
                  >
                    <ThumbsUp
                      size={15}
                      color={liked ? colors.blue : colors.muted}
                    />
                    <Text
                      style={[styles.reactionCount, liked && styles.likedText]}
                    >
                      {item.likes.length || ""}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        }}
      />
      <View style={styles.composer}>
        {replying && (
          <View style={styles.replyPreview}>
            <View style={styles.replyPreviewCopy}>
              <Text style={styles.quoteAuthor}>
                Replying to {replying.author}
              </Text>
              <Text style={styles.quoteText} numberOfLines={2}>
                {replying.text}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel reply"
              onPress={() => updateDraft({ replyId: null })}
              style={({ pressed }) => [
                styles.cancelReply,
                pressed && styles.pressed,
              ]}
            >
              <X size={20} color={colors.muted} />
            </Pressable>
          </View>
        )}
        <View style={styles.composeRow}>
          <TextInput
            ref={input}
            accessibilityLabel={`Private note`}
            placeholder="Private note"
            placeholderTextColor="#687b91"
            value={draft.text}
            onChangeText={(text) => updateDraft({ text })}
            multiline
            maxLength={2000}
            style={styles.input}
            textAlignVertical="top"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add private note"
            accessibilityState={{ disabled: !draft.text.trim() }}
            disabled={!draft.text.trim()}
            onPress={send}
            style={({ pressed }) => [
              styles.send,
              !draft.text.trim() && styles.sendDisabled,
              pressed && styles.pressed,
            ]}
          >
            <ArrowUp size={23} color={draft.text.trim() ? "#fff" : "#63738a"} />
          </Pressable>
        </View>
        <Text style={styles.localNote}>
          Only you can see these notes · Nothing sent to staff
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.light },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.navy,
  },
  jobIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#2a456b",
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { color: "#fff", fontSize: 18, fontWeight: "700" },
  subtitle: { color: "#c3cfdf", fontSize: 12, lineHeight: 18, marginTop: 2 },
  demo: {
    borderWidth: 1,
    borderColor: "#53657d",
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  demoText: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.7,
    color: "#d5deeb",
  },
  jobLink: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: "#eaf1ff",
    borderBottomWidth: 1,
    borderColor: "#dbe5f6",
  },
  address: { flex: 1, fontSize: 13, color: colors.blue },
  jobLinkLabel: { color: colors.blue, fontSize: 13, fontWeight: "600" },
  list: { flex: 1 },
  messages: {
    paddingHorizontal: 12,
    paddingTop: 14,
    paddingBottom: 18,
    gap: 16,
  },
  day: { alignItems: "center", marginBottom: 4 },
  dayText: {
    fontSize: 11,
    color: colors.muted,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: "#e9eef5",
  },
  messageRow: {
    flexDirection: "row",
    gap: 7,
    alignItems: "flex-end",
    paddingRight: 16,
  },
  ownRow: { justifyContent: "flex-end", paddingRight: 0, paddingLeft: 26 },
  avatar: {
    width: 27,
    height: 27,
    borderRadius: 9,
    backgroundColor: "#e0e7f1",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  avatarText: { color: colors.navy, fontSize: 10, fontWeight: "700" },
  bubble: {
    flexShrink: 1,
    minWidth: 0,
    borderRadius: 16,
    borderBottomLeftRadius: 4,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 2,
  },
  ownBubble: {
    backgroundColor: "#dceaff",
    borderColor: "#dceaff",
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 4,
  },
  author: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.red,
    marginBottom: 5,
  },
  ownAuthor: { color: colors.blue },
  messageText: { color: colors.navy, fontSize: 15, lineHeight: 22 },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: colors.blue,
    borderRadius: 7,
    backgroundColor: "#f2f6fd",
    padding: 9,
    marginBottom: 8,
  },
  quoteAuthor: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.blue,
    marginBottom: 3,
  },
  quoteText: { fontSize: 12, lineHeight: 18, color: "#455e7f" },
  messageFooter: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 3,
    marginTop: 3,
  },
  time: { flex: 1, color: colors.muted, fontSize: 10, marginRight: 5 },
  messageAction: {
    minWidth: 44,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
  actionLabel: { color: colors.muted, fontSize: 11 },
  reactionCount: { color: colors.muted, fontSize: 11, fontWeight: "600" },
  liked: { backgroundColor: "#eaf1ff" },
  likedText: { color: colors.blue },
  composer: {
    backgroundColor: "#fff",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  composeRow: { flexDirection: "row", alignItems: "flex-end", gap: 9 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    maxHeight: 120,
    backgroundColor: colors.light,
    borderRadius: 19,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    fontSize: 16,
    lineHeight: 22,
    color: colors.navy,
  },
  send: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.blue,
  },
  sendDisabled: { backgroundColor: "#e4eaf2" },
  localNote: {
    fontSize: 10,
    color: colors.muted,
    marginTop: 5,
    paddingLeft: 4,
  },
  replyPreview: {
    flexDirection: "row",
    alignItems: "center",
    borderLeftWidth: 3,
    borderLeftColor: colors.blue,
    borderRadius: 7,
    backgroundColor: "#f2f6fd",
    marginBottom: 9,
    paddingLeft: 10,
    paddingVertical: 7,
  },
  replyPreviewCopy: { flex: 1, minWidth: 0 },
  cancelReply: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.65 },
});
