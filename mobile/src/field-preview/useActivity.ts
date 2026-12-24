import { useMemo, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { RichProps } from "../../field-preview/messaging";
import { inView, typingLabel, type Receipt } from "./activityRules";

// One controller per keyed thread. No text, device tokens or profile photos
// are passed to the activity RPC. Refetch on hints and reconcile missed events.
export function useActivity(p: RichProps, covered: boolean) {
  const props = useRef(p);
  props.current = p;
  const hidden = useRef(covered);
  hidden.current = covered;
  const [who, show] = useState<string[]>([]);
  const [receipts, set] = useState<Map<string, Receipt>>(new Map());
  const viewport = useRef({ offset: 0, height: 0 });
  const frames = useRef(
    new Map<string, { y: number; height: number }>(),
  ).current;
  const actions = useRef({
    changed: () => {},
    wake: () => {},
    typing: (_active: boolean) => {},
  });
  useEffect(() => {
    let alive = true,
      busy = false,
      queued = false,
      session = 0,
      unavailable = false;
    let typing = false,
      published = false,
      lastBeat = 0,
      refreshing = "";
    const delivered = new Set<string>(),
      seen = new Set<string>(),
      read = new Set<string>();
    let visible: string[] = [];
    let dwell: ReturnType<typeof setTimeout> | undefined,
      stop: ReturnType<typeof setTimeout> | undefined,
      expire: ReturnType<typeof setTimeout> | undefined;
    const active = () =>
      alive && AppState.currentState === "active" && !hidden.current;
    const clearSignal = () => {
      typing = false;
      clearTimeout(stop);
      if (!published) return;
      published = false;
      void props.current
        .status({ mine: [], delivered: [], seen: [], typing: false })
        .catch(() => {});
    };
    const pause = () => {
      session++;
      queued = false;
      clearTimeout(dwell);
      clearTimeout(expire);
      visible = [];
      clearSignal();
      if (alive) show((prev) => (prev.length ? [] : prev));
    };
    let stopWatching: (() => void) | undefined;
    let online = false;
    let messagePending = false;
    let statusPending = false;
    let wakeTimer: ReturnType<typeof setTimeout> | undefined;
    function watch() {
      if (stopWatching || AppState.currentState !== "active") return;
      stopWatching = props.current.watch?.((signal) => {
        if (!alive || AppState.currentState !== "active") return;
        if (signal.event === "offline") {
          online = false;
          return;
        }
        if (signal.event !== "ready") {
          if (
            !("kind" in signal) ||
            signal.kind !== props.current.target.kind ||
            signal.id !== props.current.target.id
          )
            return;
          // A socket join alone does not prove database changes are flowing.
          online = true;
          if (signal.event === "message") messagePending = true;
        }
        // A successful join (also after a reconnect) closes the gap between
        // loading the last snapshot and subscribing to future changes.
        unavailable = false;
        if (signal.event !== "message") statusPending = true;
        if (!active() || wakeTimer !== undefined) return;
        wakeTimer = setTimeout(() => {
          wakeTimer = undefined;
          if (messagePending) {
            messagePending = false;
            // Start the scoped transcript immediately. Don't wait for a
            // possibly unrelated slow receipt request. New rows trigger sync.
            if (active() && !props.current.history?.reading)
              void props.current.refresh().catch(() => {});
          }
          if (statusPending) {
            statusPending = false;
            void sync();
          }
        }, 35);
      });
    }
    function unwatch() {
      clearTimeout(wakeTimer);
      wakeTimer = undefined;
      messagePending = false;
      statusPending = false;
      stopWatching?.();
      stopWatching = undefined;
      online = false;
    }
    let failures = 0,
      retryAt = 0,
      nextProbe = 0,
      lastStatus = 0;
    let followUp = false;
    function checkLatest(next?: string | null) {
      if (
        !next ||
        props.current.history?.reading ||
        props.current.messages.some((m) => m.id === next)
      )
        return;
      if (refreshing) {
        if (refreshing !== next) followUp = true;
        return;
      }
      refreshing = next;
      void props.current
        .refresh()
        .catch(() => {})
        .finally(() => {
          refreshing = "";
          if (followUp) {
            followUp = false;
            void sync();
          }
        });
    }
    // An older backend may have chat but no receipt/typing RPC. This must
    // never leave the active conversation dependent on push or unread alerts.
    async function probe(valid: () => boolean) {
      const current = props.current;
      if (
        !valid() ||
        current.history?.reading ||
        current.loading ||
        refreshing ||
        Date.now() < nextProbe ||
        Date.now() < retryAt
      )
        return;
      nextProbe = Date.now() + 1000;
      try {
        const next = await current.latestId();
        if (!valid()) return;
        failures = 0;
        checkLatest(next);
      } catch (e) {
        if (!valid()) return;
        if (e instanceof Error && e.message === "ACCESS") {
          unwatch();
          pause();
          props.current.lostAccess();
          return;
        }
        retryAt =
          Date.now() + Math.min(15000, 1200 * 2 ** Math.min(++failures, 4));
      }
    }
    async function sync() {
      if (!active()) return;
      if (busy) {
        queued = true;
        return;
      }
      const current = props.current;
      const ticket = session;
      const valid = () => active() && ticket === session;
      const unread = visible.filter((id) => !read.has(id));
      busy = true;
      if (unread.length) {
        unread.forEach((id) => read.add(id));
        void current
          .markVisible(unread)
          .catch(() => unread.forEach((id) => read.delete(id)));
      }
      try {
        if (unavailable) {
          await probe(valid);
          return;
        }
        const arrived = current.messages
          .filter((m) => !m.mine && !delivered.has(m.id))
          .map((m) => m.id);
        const viewed = visible.filter((id) => !seen.has(id));
        const signal = typing && current.writable;
        const beat = signal && (!published || Date.now() - lastBeat >= 2200);
        const change = beat ? true : !signal && published ? false : null;
        if (change !== null) {
          published = change;
          lastBeat = Date.now();
        }
        const mine = current.messages.filter((m) => m.mine).map((m) => m.id);
        lastStatus = Date.now();
        const result = await current.status({
          mine,
          delivered: arrived,
          seen: viewed,
          typing: change,
        });
        if (!valid()) return;
        arrived.forEach((id) => delivered.add(id));
        viewed.forEach((id) => seen.add(id));
        show((prev) =>
          prev.join() === result.typing.join() ? prev : result.typing,
        );
        clearTimeout(expire);
        if (result.typing.length)
          expire = setTimeout(() => {
            if (valid()) show([]);
          }, 6500);
        set((prev) => {
          if (
            prev.size === result.receipts.length &&
            result.receipts.every((r) => {
              const before = prev.get(r.id);
              return (
                before &&
                before.delivered === r.delivered &&
                before.seen === r.seen &&
                before.total === r.total
              );
            })
          )
            return prev;
          return new Map(result.receipts.map((r) => [r.id, r]));
        });
        checkLatest(result.latest_id);
        failures = 0;
      } catch (error) {
        if (!valid()) return;
        if (error instanceof Error && error.message === "ACCESS") {
          unwatch();
          pause();
          props.current.lostAccess();
        } else if (error instanceof Error && error.message === "UNAVAILABLE") {
          unavailable = true;
          await probe(valid);
        } else {
          lastStatus = 0;
          // A temporarily unhealthy receipt service must not block reading.
          await probe(valid);
        }
      } finally {
        busy = false;
        if (queued) {
          queued = false;
          void sync();
        }
      }
    }
    const changed = () => {
      visible = [];
      clearTimeout(dwell);
      if (!active()) return;
      // Wait for initial scroll-to-end, resizing, swiping and navigation to
      // settle. A fetched message or an inbox "mark read" is not a view.
      dwell = setTimeout(() => {
        if (!active()) return;
        const box = viewport.current;
        visible = props.current.messages
          .filter((m) => {
            const row = frames.get(m.id);
            return (
              !m.mine &&
              row &&
              inView(row.y, row.height, box.offset, box.height)
            );
          })
          .map((m) => m.id);
        if (
          visible.some((id) => (!unavailable && !seen.has(id)) || !read.has(id))
        )
          void sync();
      }, 550);
    };
    function edit(writing: boolean) {
      clearTimeout(stop);
      const next = writing && active() && props.current.writable;
      if (next) stop = setTimeout(() => edit(false), 3600);
      if (next !== typing) {
        typing = next;
        void sync();
      }
    }
    actions.current = {
      changed,
      typing: edit,
      wake: () => {
        if (!active()) {
          pause();
          return;
        }
        changed();
        void sync();
      },
    };
    watch();
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        unwatch();
        pause();
        return;
      }
      watch();
      changed();
      void sync();
    });
    const timer = setInterval(() => {
      if (
        unavailable ||
        (typing && Date.now() - lastBeat >= 2200) ||
        Date.now() - lastStatus >= (online ? 10000 : 2400) ||
        visible.some((id) => !read.has(id))
      )
        void sync();
    }, 1250);
    return () => {
      alive = false;
      unwatch();
      pause();
      clearInterval(timer);
      sub.remove();
      actions.current = { changed: () => {}, wake: () => {}, typing: () => {} };
    };
  }, [frames, p.watch, p.scope, p.target.kind, p.target.id]);
  const keys = useMemo(
    () => p.messages.map((m) => m.id).join(","),
    [p.messages],
  );
  useEffect(() => {
    if (covered || !p.writable) actions.current.typing(false);
    const ids = new Set(keys.split(","));
    for (const id of frames.keys()) if (!ids.has(id)) frames.delete(id);
    actions.current.wake();
  }, [
    keys,
    covered,
    p.writable,
    frames,
    p.watch,
    p.scope,
    p.target.kind,
    p.target.id,
  ]);
  return {
    label: typingLabel(who),
    receipts,
    edit: (active: boolean) => actions.current.typing(active),
    row: (id: string, y: number, height: number) => {
      const old = frames.get(id);
      if (old?.y === y && old.height === height) return;
      frames.set(id, { y, height });
      actions.current.changed();
    },
    resize: (height: number, offset = viewport.current.offset) => {
      if (
        viewport.current.height === height &&
        viewport.current.offset === offset
      )
        return;
      viewport.current = { height, offset };
      actions.current.changed();
    },
  };
}
