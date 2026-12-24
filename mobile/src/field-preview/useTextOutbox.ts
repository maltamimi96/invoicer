import { PrivacyReady } from "./ScreenSafety";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import type { RichProps } from "../../field-preview/messaging";
import {
  clearConversation,
  onConversationRevoked,
  readConversation,
  saveConversation,
  type Draft,
  type Queued,
} from "./conversationStore";

const blank = (): Draft => ({ body: "", refs: [] });
const hasContent = (d: Draft) => !!(d.body || d.replyId || d.refs.length);

// One writer for the unlocked, keyed thread. Never hand drafts to a background
// worker. Only new sends from this session may automatically retry.
export function useTextOutbox(
  p: RichProps,
  draft: Draft,
  restore: (d: Draft) => void,
  sent: () => void,
) {
  const verified = useContext(PrivacyReady);
  const allowed = useRef(verified);
  allowed.current = verified;
  const scope = [p.scope, p.target.kind, p.target.id].join(".");
  const current = useRef({ p, restore, sent });
  current.current = { p, restore, sent };
  const [queue, update] = useState<Queued[]>([]);
  // Show a clock immediately. The sender still only drains durable items.
  const [saving, stage] = useState<Queued | null>(null);
  const [ready, loaded] = useState(false);
  const [warning, warn] = useState("");
  const [unsaved, mark] = useState(false);
  const [network, setNetwork] = useState(false);
  const [attempt, reload] = useState(0);
  const [active, focus] = useState(AppState.currentState === "active");
  const epoch = useRef(0);
  const alive = useRef(false),
    outstanding = useRef<Queued[]>([]),
    writing = useRef(false);
  const committing = useRef<Promise<void> | null>(null);
  const text = useRef<Draft>(blank());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const dirty = useRef(false),
    revision = useRef(0);
  function persist() {
    clearTimeout(saveTimer.current);
    const snapshot = ++revision.current;
    const data = { queue: outstanding.current, draft: text.current };
    return (
      !data.queue.length && !hasContent(data.draft)
        ? clearConversation(scope)
        : saveConversation(scope, data)
    ).then(
      () => {
        if (alive.current && snapshot === revision.current) {
          dirty.current = false;
          mark(false);
          warn("");
        }
      },
      (err) => {
        if (alive.current && snapshot === revision.current) {
          mark(true);
          warn(
            "Couldn’t save securely on this device. Keep this chat open and try again.",
          );
        }
        throw err;
      },
    );
  }
  function flush() {
    if (dirty.current && !writing.current) void persist().catch(() => {});
  }
  useLayoutEffect(() => {
    stage(null);
    if (!p.writable) {
      void clearConversation(scope).catch(() => {});
      update([]);
      loaded(false);
      warn("");
      dirty.current = false;
      mark(false);
      return;
    }
    let cancelled = false;
    alive.current = true;
    setNetwork(false);
    const detach = onConversationRevoked(scope, () => {
      cancelled = true;
      alive.current = false;
      epoch.current++;
      clearTimeout(saveTimer.current);
      dirty.current = false;
    });
    void readConversation(scope)
      .then((data) => {
        if (cancelled) return;
        // Restored requests might already have reached the server. Retry explicitly
        // with the original key, which the server checks against the entire payload.
        text.current = data.draft;
        current.current.restore(data.draft);
        outstanding.current = data.queue.map((q) => ({ ...q, failed: true }));
        update(outstanding.current);
        warn("");
        loaded(true);
      })
      .catch(() => {
        if (!cancelled) warn("Couldn’t unlock saved messages. Tap to retry.");
      });
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") flush();
      focus(state === "active");
    });
    return () => {
      detach();
      epoch.current++;
      alive.current = false;
      cancelled = true;
      clearTimeout(saveTimer.current);
      sub.remove();
      if (current.current.p.writable && !writing.current) flush();
    };
  }, [scope, p.writable, attempt]);
  useLayoutEffect(() => {
    if (!ready || !alive.current || writing.current) return;
    if (
      draft.body === text.current.body &&
      draft.replyId === text.current.replyId &&
      draft.refs === text.current.refs
    )
      return;
    text.current = draft;
    revision.current++;
    dirty.current = true;
    mark(true);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 300);
  }, [draft.body, draft.replyId, draft.refs, ready]);
  function replace(next: Queued[]) {
    outstanding.current = next;
    update(next);
  }
  async function enqueue(value: Draft, key: string) {
    if (
      writing.current ||
      !ready ||
      !alive.current ||
      outstanding.current.length >= 10
    )
      return false;
    const generation = epoch.current;
    writing.current = true;
    const before = outstanding.current,
      original = text.current;
    const item = {
      key,
      draft: value,
      attempts: 0,
      failed: false,
      created_at: new Date().toISOString(),
    };
    outstanding.current = [...before, item];
    stage(item);
    text.current = blank();
    try {
      committing.current = persist();
      await committing.current;
      if (!alive.current || epoch.current !== generation) return false;
      update(outstanding.current);
      return true;
    } catch {
      if (epoch.current !== generation) return false;
      outstanding.current = before;
      text.current = original;
      dirty.current = true;
      return false;
    } finally {
      if (epoch.current === generation) stage(null);
      writing.current = false;
      committing.current = null;
    }
  }
  function resolve(key: string, retry: boolean) {
    if (
      writing.current ||
      network ||
      !alive.current ||
      !outstanding.current[0]?.failed ||
      outstanding.current[0].key !== key
    )
      return;
    const [head, ...tail] = outstanding.current;
    replace(retry ? [{ ...head, attempts: 0, failed: false }, ...tail] : tail);
    void persist().catch(() => {});
  }
  const head = queue[0];
  const canRun =
    verified &&
    ready &&
    active &&
    p.writable &&
    !p.disabled &&
    !p.loading &&
    !network;
  useEffect(() => {
    if (!canRun || !head || head.failed) return;
    const generation = epoch.current;
    const valid = () => alive.current && generation === epoch.current;
    const timer = setTimeout(
      async () => {
        if (committing.current) await committing.current.catch(() => {});
        if (
          !valid() ||
          !allowed.current ||
          outstanding.current[0] !== head ||
          AppState.currentState !== "active" ||
          current.current.p.disabled ||
          current.current.p.loading
        )
          return;
        setNetwork(true);
        try {
          await current.current.p.send(head.draft, head.key);
          if (committing.current) await committing.current.catch(() => {});
          if (!valid()) return;
          replace(outstanding.current.slice(1));
          current.current.sent();
        } catch (e) {
          if (committing.current) await committing.current.catch(() => {});
          if (!valid()) return;
          const code = e instanceof Error ? e.message : "";
          if (code === "ACCESS") {
            alive.current = false;
            clearTimeout(saveTimer.current);
            void clearConversation(scope).catch(() => {});
            current.current.p.lostAccess();
            return;
          }
          const attempts = head.attempts + 1;
          const failed =
            code === "INVALID" || code === "UNAVAILABLE" || attempts >= 4;
          replace([
            { ...head, attempts, failed },
            ...outstanding.current.slice(1),
          ]);
        } finally {
          if (valid()) {
            void persist().catch(() => {});
            setNetwork(false);
          }
        }
      },
      [0, 1400, 4000, 10000][head.attempts] ?? 10000,
    );
    return () => clearTimeout(timer);
  }, [canRun, head]);
  return {
    ready,
    queue: saving && !queue.includes(saving) ? [...queue, saving] : queue,
    unsaved,
    warning,
    network,
    resolve,
    enqueue,
    recover: () => {
      if (!ready) reload((n) => n + 1);
      else void persist().catch(() => {});
    },
  };
}
