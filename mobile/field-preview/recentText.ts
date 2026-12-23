import type { Message, Target } from "./messaging";

// One instance per authenticated workspace, never persisted. Keep only the
// short text needed to paint the bottom of the conversation during refresh.
export type RecentLine = Pick<
  Message,
  "id" | "author" | "mine" | "content" | "created_at"
>;
type Entry = { lines: RecentLine[]; until: number };
const lifetime = 45_000;
const key = (t: Target) => t.kind + ":" + t.id;
function excerpt(text: string, length: number) {
  if (text.length <= length) return text;
  return text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

export function recentText(now = () => performance.now()) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Only one live conversation can own the active screen.
  let pending: Target | undefined;
  function changed() {
    clearTimeout(timer);
    const oldest = entries.values().next().value;
    if (oldest) timer = setTimeout(expire, Math.max(1, oldest.until - now()));
    listeners.forEach((notify) => notify());
  }
  function expire() {
    const time = now();
    for (const [id, entry] of entries)
      if (time >= entry.until) entries.delete(id);
    changed();
  }
  function forget(target: Target) {
    if (pending && key(pending) === key(target)) pending = undefined;
    if (entries.delete(key(target))) changed();
  }
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    read(target: Target) {
      const value = entries.get(key(target));
      return value && value.until > now() ? value.lines : null;
    },
    // Capture a single-use ticket before a read. Lock, directory loss
    // or denial must win over late replies, even for the same user.
    begin(target: Target) {
      const ticket = (pending = { ...target });
      return (rows: Message[]) => {
        if (ticket !== pending) return;
        pending = undefined;
        const id = key(ticket);
        entries.delete(id);
        if (rows.length) {
          const lines = rows
            .slice(-10)
            .map(({ id, author, mine, content, created_at, file }) => ({
              id: id.slice(0, 64),
              author: excerpt(author, 64),
              mine,
              content: excerpt(
                file && (!content || content === file.name)
                  ? "Attachment"
                  : content,
                640,
              ),
              created_at: created_at.slice(0, 40),
            }));
          entries.set(id, { lines, until: now() + lifetime });
          if (entries.size > 6) entries.delete(entries.keys().next().value!);
        }
        changed();
      };
    },
    // A successful foreground poll can keep an unchanged open conversation
    // warm. Never revive expired or revoked text, or extend it just for a tap.
    confirm(target: Target, rows: { id: string; text: string }[]) {
      const id = key(target);
      const entry = entries.get(id);
      if (!entry) return;
      if (
        entry.until <= now() ||
        rows.length !== entry.lines.length ||
        rows.some(
          (row, i) =>
            row.id !== entry.lines[i].id ||
            excerpt(row.text, 640) !== entry.lines[i].content,
        )
      ) {
        entries.delete(id);
      } else {
        entries.delete(id);
        entries.set(id, { lines: entry.lines, until: now() + lifetime });
      }
      changed();
    },
    forget,
    retain(kind: Target["kind"], ids: string[]) {
      const eligible = new Set(ids);
      if (pending?.kind === kind && !eligible.has(pending.id))
        pending = undefined;
      let removed = false;
      for (const id of entries.keys()) {
        if (
          id.startsWith(kind + ":") &&
          !eligible.has(id.slice(kind.length + 1))
        ) {
          removed = true;
          entries.delete(id);
        }
      }
      if (removed) changed();
    },
    clear() {
      pending = undefined;
      entries.clear();
      changed();
    },
  };
}
export type RecentText = ReturnType<typeof recentText>;
