import { test } from "node:test";
import assert from "node:assert/strict";
import { recentText } from "./recentText.ts";
const job = { kind: "job", id: "one" };
const staff = { kind: "staff", id: "one" };
const message = {
  id: "a",
  author: "Staff",
  content: "Check flashing",
  mine: false,
  created_at: "2026-12-23T01:00:00Z",
};
function setup(t) {
  let clock = 0;
  const cache = recentText(() => clock);
  t.after(() => cache.clear());
  return {
    cache,
    advance: (ms) => {
      clock += ms;
    },
  };
}
test("same id in job, staff and another session cannot share previews", (t) => {
  const { cache } = setup(t);
  cache.begin(job)([message]);
  assert.deepEqual(cache.read(job), [message]);
  assert.equal(cache.read(staff), null);
  assert.equal(setup(t).cache.read(job), null);
  cache.begin(staff)([{ ...message, content: "Team" }]);
  cache.retain("staff", []);
  assert.equal(cache.read(staff), null);
  assert.deepEqual(cache.read(job), [message]);
});
test("directory loss during first request, clear, and denial block late responses", (t) => {
  const { cache } = setup(t);
  for (const action of [
    () => cache.retain("job", ["other"]),
    () => cache.forget(job),
    () => cache.clear(),
  ]) {
    const done = cache.begin(job);
    action();
    done([message]);
    assert.equal(cache.read(job), null);
  }
  const older = cache.begin(job);
  const newer = cache.begin(job);
  newer([message]);
  older([]);
  newer([]);
  assert.deepEqual(cache.read(job), [message]);
});
test("bound both retained text and conversation count, expire regardless of reads", (t) => {
  const { cache, advance } = setup(t);
  const rows = Array.from({ length: 13 }, (_, i) => ({
    ...message,
    id: String(i),
    content: "a".repeat(1300),
  }));
  cache.begin(job)(rows);
  assert.equal(cache.read(job).length, 10);
  assert.equal(cache.read(job)[0].id, "3");
  assert.equal(cache.read(job)[0].content.length, 640);
  advance(44000);
  assert.ok(cache.read(job));
  advance(1000);
  assert.equal(cache.read(job), null);
  for (let n = 0; n < 7; n++)
    cache.begin({ ...staff, id: String(n) })([message]);
  assert.equal(cache.read({ ...staff, id: "0" }), null);
  assert.ok(cache.read({ ...staff, id: "1" }));
});
test("only visible text projection retained, no media, access, references or raw identifiers", (t) => {
  const { cache } = setup(t);
  cache.begin(job)([
    {
      ...message,
      content: "name.png",
      file: { name: "name.png", path: "private", uri: "file://private" },
      refs: [{ id: "private" }],
      authorId: "private",
      portrait: "private",
      access: "private",
      reactions: [{ emoji: "private" }],
    },
  ]);
  assert.deepEqual(cache.read(job), [{ ...message, content: "Attachment" }]);
});
test("replace changed and deleted messages, notify mounted previews on lock", (t) => {
  const { cache } = setup(t);
  const changes = [];
  const off = cache.subscribe(() => changes.push(cache.read(job)?.[0].content));
  cache.begin(job)([message]);
  cache.begin(job)([{ ...message, content: "New" }]);
  cache.begin(job)([]);
  assert.equal(cache.read(job), null);
  cache.begin(job)([message]);
  cache.clear();
  off();
  cache.begin(job)([message]);
  assert.deepEqual(changes, [
    "Check flashing",
    "New",
    undefined,
    "Check flashing",
    undefined,
  ]);
});
test("successful polls keep an open chat warm but cannot resurrect old or changed text", (t) => {
  const { cache, advance } = setup(t);
  const same = [{ id: message.id, text: message.content }];
  cache.begin(job)([message]);
  advance(30000);
  cache.confirm(job, same);
  advance(30000);
  assert.deepEqual(cache.read(job), [message]);
  cache.confirm(job, [{ id: message.id, text: "Changed" }]);
  assert.equal(cache.read(job), null);
  cache.confirm(job, same);
  assert.equal(cache.read(job), null);
  cache.begin(job)([message]);
  advance(46000);
  cache.confirm(job, same);
  assert.equal(cache.read(job), null);
});
