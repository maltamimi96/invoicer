import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(
  new URL("../src/field-preview/playbackRules.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
});
const { nextPlaybackRate, playbackSeconds, seekFromTouch } = await import(
  "data:text/javascript;base64," + Buffer.from(outputText).toString("base64")
);
test("speed cycles through supported rates and recovers from an invalid rate", () => {
  assert.equal(nextPlaybackRate(1), 1.5);
  assert.equal(nextPlaybackRate(1.5), 2);
  assert.equal(nextPlaybackRate(2), 1);
  assert.equal(nextPlaybackRate(NaN), 1);
});
test("seek retains a paused position and clamps both ends", () => {
  assert.equal(playbackSeconds(42.5, 120), 42.5);
  assert.equal(playbackSeconds(-10, 120), 0);
  assert.equal(playbackSeconds(130, 120), 120);
});
test("invalid or unloaded timing never propagates a nonfinite seek", () => {
  for (const [value, duration] of [
    [NaN, 120],
    [Infinity, 120],
    [1, NaN],
    [1, 0],
    [1, -1],
  ])
    assert.equal(playbackSeconds(value, duration), 0);
});
test("touch seeking maps actual track width and safely clamps outside taps", () => {
  assert.equal(seekFromTouch(50, 200, 120), 30);
  assert.equal(seekFromTouch(-1, 200, 120), 0);
  assert.equal(seekFromTouch(220, 200, 120), 120);
  assert.equal(seekFromTouch(10, 0, 120), 0);
  assert.equal(seekFromTouch(NaN, 200, 120), 0);
});
