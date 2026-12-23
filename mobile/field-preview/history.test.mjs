import { test } from "node:test";
import assert from "node:assert/strict";
import { messagePage } from "./history.ts";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const uid = id(1),
  bid = id(2),
  target = { kind: "job", id: id(3) };
const time = "2026-12-24T10:00:00.123456+00:00";
const cursor = { id: id(100), created_at: time };
function fixture(rows = [], error = null) {
  const calls = [];
  const q = {
    from(v) {
      calls.push(["from", v]);
      return this;
    },
    select(v) {
      calls.push(["select", v]);
      return this;
    },
    eq(...v) {
      calls.push(["eq", ...v]);
      return this;
    },
    or(v) {
      calls.push(["or", v]);
      return this;
    },
    order(...v) {
      calls.push(["order", ...v]);
      return this;
    },
    limit(v) {
      calls.push(["limit", v]);
      return this;
    },
    then(resolve) {
      const condition = calls.find((c) => c[0] === "or")[1];
      const [, op, ts, tie, key] =
        /^created_at\.(lt|gt)\.(.+),and\(created_at\.eq\..+,id\.(gt|lt)\.([a-f0-9-]+)\)$/.exec(
          condition,
        );
      let result = rows.filter((r) =>
        calls.filter((c) => c[0] === "eq").every((c) => r[c[1]] === c[2]),
      );
      result = result.filter((r) =>
        op === "lt"
          ? r.created_at < ts || (r.created_at === ts && r.id > key)
          : r.created_at > ts || (r.created_at === ts && r.id < key),
      );
      const orders = calls.filter((c) => c[0] === "order");
      result.sort((a, b) => {
        for (const [, field, options] of orders) {
          const cmp = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
          if (cmp) return options.ascending ? cmp : -cmp;
        }
        return 0;
      });
      return Promise.resolve({ data: result.slice(0, 100), error }).then(
        resolve,
      );
    },
  };
  return { q, calls };
}
const row = (n, extra = {}) => ({
  id: id(n),
  business_id: bid,
  work_order_id: target.id,
  author_user_id: uid,
  author_name: "Synthetic worker",
  content: `Message ${n}`,
  created_at: time,
  ...extra,
});
test("older uses exclusive mixed-order keyset, nearest 100 and chronological tie order", async () => {
  const { q, calls } = fixture(
    Array.from({ length: 250 }, (_, n) => row(n + 1)),
  );
  const result = await messagePage(q, uid, bid, target, cursor, "older");
  assert.equal(result.length, 100);
  assert.equal(result[0].id, id(200));
  assert.equal(result.at(-1).id, id(101));
  assert.ok(!result.some((r) => r.id === cursor.id));
  assert.deepEqual(
    calls.filter((c) => c[0] === "order"),
    [
      ["order", "created_at", { ascending: false }],
      ["order", "id", { ascending: true }],
    ],
  );
  assert.ok(calls.find((c) => c[0] === "or")[1].includes(time));
  assert.equal(result[0].author, "Synthetic worker");
  assert.equal(result[0].mine, true);
});
test("newer reverses query direction to avoid jumping across a >100-message gap", async () => {
  const { q, calls } = fixture(
    Array.from({ length: 250 }, (_, n) => row(n + 1)),
  );
  const result = await messagePage(
    q,
    uid,
    bid,
    target,
    { ...cursor, id: id(220) },
    "newer",
  );
  assert.equal(result[0].id, id(219));
  assert.equal(result.at(-1).id, id(120));
  assert.deepEqual(
    calls.filter((c) => c[0] === "order"),
    [
      ["order", "created_at", { ascending: true }],
      ["order", "id", { ascending: false }],
    ],
  );
});
test("both queries retain business and thread isolation with older time branches", async () => {
  for (const kind of ["job", "staff"]) {
    const t = { ...target, kind };
    const records = [
      row(101, { created_at: "2026-12-23T10:00:00.123456+00:00" }),
      row(102, { business_id: id(99) }),
      row(103, { work_order_id: id(99) }),
    ].map((r) =>
      kind === "staff"
        ? {
            ...r,
            conversation_id: r.work_order_id,
            sender_id: id(8),
            body: r.content,
            reply_to_id: id(9),
          }
        : r,
    );
    const { q, calls } = fixture(records);
    const result = await messagePage(q, uid, bid, t, cursor, "older");
    assert.equal(result.length, 1);
    assert.equal(result[0].id, id(101));
    assert.ok(
      calls.some(
        (c) => c[0] === "eq" && c[1] === "business_id" && c[2] === bid,
      ),
    );
    assert.ok(
      calls.some(
        (c) =>
          c[0] === "eq" &&
          c[1] === (kind === "job" ? "work_order_id" : "conversation_id") &&
          c[2] === t.id,
      ),
    );
    if (kind === "staff") {
      assert.equal(result[0].author, "Team member");
      assert.equal(result[0].authorId, id(8));
      assert.equal(result[0].reply_id, id(9));
      assert.equal(result[0].mine, false);
    }
  }
});
test("rejects cursor injection, impossible date, unsafe scope and direction before query", async () => {
  for (const bad of [
    { ...cursor, id: `${id(100)},id.gt.x` },
    { ...cursor, created_at: `${time}),id.neq.x` },
    { ...cursor, created_at: "2026-02-30T00:00:00Z" },
  ]) {
    const { q, calls } = fixture();
    await assert.rejects(
      messagePage(q, uid, bid, target, bad, "older"),
      /INVALID/,
    );
    assert.equal(calls.length, 0);
  }
  const { q, calls } = fixture();
  await assert.rejects(
    messagePage(q, uid, "bad", target, cursor, "older"),
    /INVALID/,
  );
  await assert.rejects(
    messagePage(q, uid, bid, target, cursor, "any"),
    /INVALID/,
  );
  assert.equal(calls.length, 0);
});
test("propagates authorization and unavailable errors; empty pages are legitimate", async () => {
  for (const [code, message] of [
    ["42501", "ACCESS"],
    ["PGRST301", "ACCESS"],
    ["42P01", "UNAVAILABLE"],
    ["XX000", "REQUEST"],
  ]) {
    const { q } = fixture([], { code });
    await assert.rejects(
      messagePage(q, uid, bid, target, cursor, "older"),
      new RegExp(message),
    );
  }
  assert.deepEqual(
    await messagePage(fixture().q, uid, bid, target, cursor, "newer"),
    [],
  );
});
