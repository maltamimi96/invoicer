import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { synthesize, send, receive } from "./tones.mjs";
const source = readFileSync(
  new URL("../src/field-preview/toneRules.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { advanceTones, initialToneState } = await import(
  "data:text/javascript;base64," + Buffer.from(compiled).toString("base64")
);
const epoch = Date.parse("2026-01-01T00:00:00Z");
const m = (id, seconds, mine = false) => ({
  id,
  mine,
  created_at: new Date(epoch + seconds * 1000).toISOString(),
});
const gate = (seconds, overrides = {}) => ({
  now: epoch + seconds * 1000,
  enabled: true,
  quiet: false,
  active: true,
  ...overrides,
});
const base = () =>
  advanceTones(initialToneState(), [m("old", 0)], gate(1)).state;
test("initial load, including first nonempty data after loading, is silent", () => {
  const empty = advanceTones(initialToneState(), [], gate(0));
  assert.equal(empty.receive, false);
  assert.equal(
    advanceTones(empty.state, [m("first", 1)], gate(2)).receive,
    false,
  );
});
test("new incoming message sounds once; duplicate/reordered/reaction-only updates do not", () => {
  const next = advanceTones(base(), [m("new", 2), m("old", 0)], gate(3));
  assert.equal(next.receive, true);
  assert.equal(
    advanceTones(next.state, [m("old", 0), m("new", 2)], gate(4)).receive,
    false,
  );
});
test("own echoes, backfill, invalid timestamps, future and stale arrivals are silent", () => {
  for (const row of [
    m("own", 2, true),
    m("history", -10),
    { ...m("bad", 2), created_at: "bad" },
    m("future", 5),
    m("older", 0),
  ])
    assert.equal(advanceTones(base(), [row], gate(3)).receive, false);
  assert.equal(advanceTones(base(), [m("stale", 2)], gate(30)).receive, false);
});
test("muted, covered/recording and background arrivals are consumed without later replay", () => {
  for (const flag of [{ enabled: false }, { quiet: true }, { active: false }]) {
    const hidden = advanceTones(base(), [m("hidden", 2)], gate(3, flag));
    assert.equal(hidden.receive, false);
    const resume = advanceTones(
      hidden.state,
      [m("hidden", 2), m("caught-up", 4)],
      gate(5),
    );
    assert.equal(resume.receive, false);
    assert.equal(
      advanceTones(resume.state, [m("fresh", 6)], gate(7)).receive,
      true,
    );
  }
});
test("resume baseline rejects delayed fetch from background, accepts only later fresh arrivals", () => {
  const resumed = advanceTones(
    { ...base(), allowed: false },
    [m("old", 0)],
    gate(20),
  );
  assert.equal(
    advanceTones(resumed.state, [m("delayed", 19)], gate(21)).receive,
    false,
  );
  assert.equal(
    advanceTones(resumed.state, [m("new", 21)], gate(22)).receive,
    true,
  );
});
test("a batch triggers one cue; IDs remain bounded and old evicted messages stay silent", () => {
  const rows = Array.from({ length: 600 }, (_, i) => m(String(i), i + 2));
  const result = advanceTones(base(), rows, gate(602));
  assert.equal(result.receive, true);
  assert.equal(result.state.seen.size, 512);
  assert.equal(advanceTones(result.state, [rows[0]], gate(603)).receive, false);
});
test("original WAVs match generator, mono 16-bit PCM, specified durations and low peaks", () => {
  for (const [name, voices, duration, ceiling] of [
    ["sent", send, 0.132, 0.075],
    ["received", receive, 0.204, 0.106],
  ]) {
    const data = readFileSync(
      new URL(`../src/field-preview/chat-${name}.wav`, import.meta.url),
    );
    assert.deepEqual(data, synthesize(voices));
    assert.equal(data.toString("ascii", 0, 4), "RIFF");
    assert.equal(data.readUInt16LE(20), 1);
    assert.equal(data.readUInt16LE(22), 1);
    assert.equal(data.readUInt16LE(34), 16);
    assert.ok(Math.abs((data.length - 44) / 2 / 44100 - duration) < 1 / 44100);
    let peak = 0;
    for (let i = 44; i < data.length; i += 2)
      peak = Math.max(peak, Math.abs(data.readInt16LE(i)) / 32767);
    assert.ok(peak > 0.03 && peak <= ceiling);
    assert.equal(data.readInt16LE(44), 0);
    assert.ok(Math.abs(data.readInt16LE(data.length - 2)) / 32767 < 0.0002);
  }
});
