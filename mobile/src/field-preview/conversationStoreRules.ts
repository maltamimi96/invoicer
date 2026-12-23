import type { Ref } from "../../field-preview/messaging";

export type Draft = { body: string; replyId?: string; refs: Ref[] };
export type Queued = {
  key: string;
  draft: Draft;
  created_at: string;
  attempts: number;
  failed: boolean;
};
export type ConversationState = { draft: Draft; queue: Queued[] };
type Store = {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};
const chunkBytes = 1800;
const maxChunks = 450;
const kinds = new Set(["person", "job", "staff", "task", "material"]);
const empty = (): ConversationState => ({
  draft: { body: "", refs: [] },
  queue: [],
});
function invalid(): never {
  throw Error("CONVERSATION_INVALID");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid();
}
function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    invalid();
  return value;
}
function draft(value: unknown): Draft {
  const d = record(value);
  fields(d, ["body", "replyId", "refs"]);
  if (
    typeof d.body !== "string" ||
    d.body.length > 10000 ||
    !Array.isArray(d.refs) ||
    d.refs.length > 10
  )
    invalid();
  const refs = d.refs.map((value) => {
    const r = record(value);
    fields(r, ["kind", "id"]);
    if (typeof r.kind !== "string" || !kinds.has(r.kind)) invalid();
    return { kind: r.kind as Ref["kind"], id: identifier(r.id) };
  });
  return {
    body: d.body,
    ...(d.replyId === undefined ? {} : { replyId: identifier(d.replyId) }),
    refs,
  };
}
export function validateConversation(value: unknown): ConversationState {
  const state = record(value);
  fields(state, ["draft", "queue"]);
  if (!Array.isArray(state.queue) || state.queue.length > 10) invalid();
  const seen = new Set<string>();
  const queue = state.queue.map((value) => {
    const q = record(value);
    fields(q, ["key", "draft", "created_at", "attempts", "failed"]);
    const key = identifier(q.key),
      text = draft(q.draft);
    if (
      seen.has(key) ||
      !text.body.trim() ||
      typeof q.created_at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(
        q.created_at,
      ) ||
      !Number.isFinite(Date.parse(q.created_at)) ||
      typeof q.attempts !== "number" ||
      !Number.isSafeInteger(q.attempts) ||
      q.attempts < 0 ||
      typeof q.failed !== "boolean"
    )
      invalid();
    seen.add(key);
    return {
      key,
      draft: text,
      created_at: q.created_at,
      attempts: q.attempts,
      failed: q.failed,
    };
  });
  return { draft: draft(state.draft), queue };
}
function prefix(scope: string) {
  if (
    typeof scope !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}\.[A-Za-z0-9_-]{1,128}\.(job|staff)\.[A-Za-z0-9_-]{1,128}$/.test(
      scope,
    )
  )
    invalid();
  return `kirei.conversation.v1.${scope}`;
}
function chunks(text: string) {
  const result: string[] = [];
  let part = "",
    bytes = 0;
  for (const char of text) {
    const n = char.codePointAt(0)!;
    const size = n <= 0x7f ? 1 : n <= 0x7ff ? 2 : n <= 0xffff ? 3 : 4;
    if (bytes + size > chunkBytes) {
      result.push(part);
      part = "";
      bytes = 0;
    }
    part += char;
    bytes += size;
  }
  if (part) result.push(part);
  if (!result.length || result.length > maxChunks) invalid();
  return result;
}
function decode(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return invalid();
  }
}
function count(value: string): number {
  const n = decode(value);
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > maxChunks)
    invalid();
  return n;
}
// Reads share the write queue: a clear cannot race a save and revive old text.
// This is a single JS-runtime store, not a cross-process synchronization API.
export function conversationVault(store: Store) {
  const pending = new Map<string, Promise<unknown>>();
  function serial<T>(
    scope: string,
    action: (base: string) => Promise<T>,
  ): Promise<T> {
    let base: string;
    try {
      base = prefix(scope);
    } catch (e) {
      return Promise.reject(e);
    }
    const next = (pending.get(base) || Promise.resolve()).then(() =>
      action(base),
    );
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    pending.set(base, tail);
    void tail.then(() => {
      if (pending.get(base) === tail) pending.delete(base);
    });
    return next;
  }
  async function head(base: string): Promise<"a" | "b" | null> {
    const h = await store.get(`${base}.head`);
    if (h !== null && h !== "a" && h !== "b") invalid();
    return h;
  }
  async function removeBank(base: string, bank: "a" | "b") {
    const key = `${base}.${bank}`,
      descriptor = await store.get(`${key}.count`);
    if (descriptor === null) return;
    // A malformed descriptor must not leave inaccessible private fragments.
    let n = maxChunks;
    try {
      n = count(descriptor);
    } catch {
      /* bounded full cleanup */
    }
    let failure: unknown;
    for (let i = 0; i < n; i++) {
      try {
        await store.remove(`${key}.${i}`);
      } catch (e) {
        failure = e;
      }
    }
    // Keep the descriptor when a delete fails, so a later clear can retry.
    if (failure) throw failure;
    await store.remove(`${key}.count`);
  }
  return {
    read: (scope: string) =>
      serial(scope, async (base) => {
        const bank = await head(base);
        if (!bank) {
          await removeBank(base, "a");
          await removeBank(base, "b");
          return empty();
        }
        const descriptor = await store.get(`${base}.${bank}.count`);
        if (descriptor === null) invalid();
        const n = count(descriptor);
        let value = "";
        for (let i = 0; i < n; i++) {
          const chunk = await store.get(`${base}.${bank}.${i}`);
          if (chunk === null || chunk.length > chunkBytes) invalid();
          value += chunk;
        }
        const state = validateConversation(decode(value));
        await removeBank(base, bank === "a" ? "b" : "a");
        return state;
      }),
    save: (scope: string, state: ConversationState): Promise<void> => {
      // Snapshot immediately: callers may edit their draft while I/O is pending.
      let parts: string[];
      try {
        parts = chunks(JSON.stringify(validateConversation(state)));
      } catch (e) {
        return Promise.reject(e);
      }
      return serial(scope, async (base) => {
        const old = await head(base),
          bank = old === "a" ? "b" : "a";
        await removeBank(base, bank);
        // Journal the chunk count first. Interrupted writes stay discoverable.
        await store.put(`${base}.${bank}.count`, JSON.stringify(parts.length));
        for (let i = 0; i < parts.length; i++)
          await store.put(`${base}.${bank}.${i}`, parts[i]);
        // Only this atomic key switches the committed version.
        await store.put(`${base}.head`, bank);
        if (old) await removeBank(base, old);
      });
    },
    clear: (scope: string) =>
      serial(scope, async (base) => {
        // Do not delete committed chunks unless removal of the head succeeds.
        await store.remove(`${base}.head`);
        const results = await Promise.allSettled([
          removeBank(base, "a"),
          removeBank(base, "b"),
        ]);
        const failed = results.find((r) => r.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      }),
  };
}
