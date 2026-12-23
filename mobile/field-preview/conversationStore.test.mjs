import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationVault } from "../src/field-preview/conversationStoreRules.ts";
const scope = "user.business.job.job-1";
const state = (body = "Roof update") => ({
  draft: { body, refs: [] },
  queue: [
    {
      key: "demo-request-1",
      draft: { body, refs: [{ kind: "job", id: "job-1" }] },
      created_at: "2026-12-24T10:00:00.000Z",
      attempts: 0,
      failed: false,
    },
  ],
});
function fixture() {
  const data = new Map();
  const store = {
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => {
      assert.ok(Buffer.byteLength(v) <= 1800);
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
  return { data, store, v: conversationVault(store) };
}
test("round trip long Unicode text, refs, reply and retry state without >2 KB writes", async () => {
  const { v } = fixture(),
    s = state("💙".repeat(5000));
  s.draft.replyId = "reply-1";
  s.queue[0].attempts = 3;
  s.queue[0].failed = true;
  await v.save(scope, s);
  assert.deepEqual(await v.read(scope), s);
});
test("maximum escaped text, 10 refs and 10 queued messages", async () => {
  const { v } = fixture(),
    s = state("\u0001".repeat(10000));
  s.draft.refs = Array.from({ length: 10 }, (_, i) => ({
    kind: "person",
    id: `person-${i}`,
  }));
  s.queue = Array.from({ length: 10 }, (_, i) => ({
    ...s.queue[0],
    key: `request-${i}`,
    draft: structuredClone(s.draft),
  }));
  await v.save(scope, s);
  assert.deepEqual(await v.read(scope), s);
});
test("isolates user, business, kind and conversation", async () => {
  const { v } = fixture();
  await v.save(scope, state());
  for (const s of [
    "other.business.job.job-1",
    "user.other.job.job-1",
    "user.business.staff.job-1",
    "user.business.job.job-2",
  ])
    assert.deepEqual(await v.read(s), {
      draft: { body: "", refs: [] },
      queue: [],
    });
  await v.clear("other.business.job.job-1");
  assert.deepEqual(await v.read(scope), state());
});
test("serializes save/read/clear and snapshots mutable input immediately", async () => {
  const { v, data } = fixture(),
    s = state("first");
  const a = v.save(scope, s);
  s.draft.body = "mutated";
  const read = v.read(scope);
  const clear = v.clear(scope);
  await a;
  assert.equal((await read).draft.body, "first");
  await clear;
  assert.equal(data.size, 0);
  assert.equal((await v.read(scope)).queue.length, 0);
});
test("failed chunk write preserves committed state and read removes abandoned chunks", async () => {
  const { v, store, data } = fixture();
  await v.save(scope, state("old"));
  const put = store.put;
  store.put = async (k, s) => {
    if (k.endsWith(".b.1")) throw Error("disk");
    await put(k, s);
  };
  await assert.rejects(v.save(scope, state("x".repeat(10000))), /disk/);
  store.put = put;
  const restart = conversationVault(store);
  assert.deepEqual(await restart.read(scope), state("old"));
  assert.ok([...data.keys()].every((k) => !k.includes(".b.")));
  await restart.save(scope, state("new"));
  assert.deepEqual(await restart.read(scope), state("new"));
});
test("failed commit keeps prior version; failed cleanup remains recoverable", async () => {
  const { v, store } = fixture();
  await v.save(scope, state("old"));
  const put = store.put;
  store.put = async (k, s) => {
    if (k.endsWith(".head")) throw Error("commit");
    await put(k, s);
  };
  await assert.rejects(v.save(scope, state("new")), /commit/);
  store.put = put;
  assert.deepEqual(await v.read(scope), state("old"));
  const remove = store.remove;
  store.remove = async (k) => {
    if (k.endsWith(".a.0")) throw Error("delete");
    await remove(k);
  };
  await assert.rejects(v.clear(scope), /delete/);
  store.remove = remove;
  assert.equal((await v.read(scope)).queue.length, 0);
});
test("rejects invalid records and scopes without writing", async () => {
  const { v, data } = fixture();
  const bad = [
    { ...state(), queue: Array(11).fill(state().queue[0]) },
    state("x".repeat(10001)),
    { ...state(), queue: [state().queue[0], state().queue[0]] },
    { ...state(), media: { uri: "file:///private" } },
    {
      ...state(),
      draft: { body: "text", refs: [{ kind: "unknown", id: "x" }] },
    },
    { ...state(), queue: [{ ...state().queue[0], attempts: -1 }] },
  ];
  for (const s of bad)
    await assert.rejects(v.save(scope, s), /CONVERSATION_INVALID/);
  for (const s of [
    "",
    "user.business.job.id.extra",
    "user/business.job.id",
    "user.business.other.id",
  ])
    await assert.rejects(v.read(s), /CONVERSATION_INVALID/);
  assert.equal(data.size, 0);
});
test("missing/corrupt committed chunks throw instead of returning an empty outbox", async () => {
  const { v, data } = fixture();
  await v.save(scope, state());
  const k = [...data.keys()].find((k) => k.endsWith(".a.0"));
  data.delete(k);
  await assert.rejects(v.read(scope), /CONVERSATION_INVALID/);
  await v.clear(scope);
  assert.equal(data.size, 0);
});
test("storage read errors propagate with no plaintext fallback", async () => {
  const { store } = fixture();
  store.get = async () => {
    throw Error("locked");
  };
  await assert.rejects(conversationVault(store).read(scope), /locked/);
});
