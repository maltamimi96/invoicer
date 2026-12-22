import { test } from "node:test";
import assert from "node:assert/strict";
import {
  vault,
  verificationWindow,
  generation,
  markerKey,
  tokenKey,
} from "./session.ts";
function setup() {
  const data = new Map(),
    store = {
      get: async (k) => data.get(k) ?? null,
      put: async (k, v) => {
        data.set(k, v);
      },
      remove: async (k) => {
        data.delete(k);
      },
    };
  return { data, store, v: vault(store), g: generation() };
}
test("biometric opt in, rotation, cancellation, invalidation and logout", async () => {
  const { data, store, v, g } = setup();
  const valid = g.begin();
  assert.equal(await v.unlock(), null);
  await v.save("first", valid);
  assert.equal(data.get(markerKey), "on");
  assert.equal(await v.unlock(), "first");
  await v.save("second", valid);
  assert.equal(await v.unlock(), "second");
  const get = store.get;
  store.get = async (k) => {
    if (k === tokenKey) throw Error("cancelled");
    return get(k);
  };
  await assert.rejects(v.unlock());
  store.get = get;
  data.delete(tokenKey);
  assert.equal(await v.unlock(), null);
  assert.equal(await v.enabled(), false);
  await v.save("third", valid);
  await v.clear();
  assert.equal(data.size, 0);
});
test("lock, account change and logout invalidate late callbacks", async () => {
  const { data, store, v, g } = setup();
  const old = g.begin(),
    valid = g.begin();
  assert.equal(await v.save("stale", old), false);
  store.put = async (k, x) => {
    data.set(k, x);
    g.invalidate();
  };
  assert.equal(await v.save("late", valid), false);
  assert.equal(data.size, 0);
});
test("storage error leaves no enabled session", async () => {
  const { store, v, g } = setup();
  store.put = async () => {
    throw Error("unavailable");
  };
  await assert.rejects(v.save("token", g.begin()));
  assert.equal(await v.enabled(), false);
});
test("sign-out still removes the protected token on marker failure and can retry", async () => {
  const { data, store, v, g } = setup();
  await v.save("test", g.begin());
  const remove = store.remove;
  store.remove = async (k) => {
    if (k === markerKey) throw Error("locked");
    await remove(k);
  };
  await assert.rejects(v.clear());
  assert.equal(data.has(tokenKey), false);
  store.remove = remove;
  await v.clear();
  assert.equal(data.size, 0);
});
test("same-phone authenticator handoff has a bounded verification window", () => {
  let now = 100;
  const window = verificationWindow(() => now);
  assert.equal(window.active(), false);
  window.start();
  now += 30000;
  assert.equal(window.active(), true);
  now += 150000;
  assert.equal(window.active(), false);
  window.start();
  window.end();
  assert.equal(window.pending(), false);
  assert.equal(window.active(), false);
});
