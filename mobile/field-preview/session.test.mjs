import "./recentText.test.mjs";
import "./chatOpening.test.mjs";
import "./history.test.mjs";
import "./conversationStore.test.mjs";
import "./playback.test.mjs";
import "./operations.test.mjs";
import "./purchasing.test.mjs";
import "./dispatch.test.mjs";
import "./tones.test.mjs";
import "./field-ui.test.mjs";
import "./orderExtraction.test.mjs";
import "./materialIntent.test.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  vault,
  automaticUnlock,
  businessMemory,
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

test("cold unlock requires installation consent and supported biometrics", async () => {
  const { store, v, g } = setup();
  let protectedReads = 0;
  const get = store.get;
  store.get = async (key) => {
    if (key === tokenKey) protectedReads++;
    return get(key);
  };
  async function reopen(available = true) {
    const gate = automaticUnlock();
    if (
      gate.take({
        enabled: await v.enabled(),
        available,
        active: true,
        blocked: false,
      })
    )
      return v.unlock();
    return null;
  }
  assert.equal(await reopen(), null);
  assert.equal(protectedReads, 0);
  await v.save("synthetic-refresh", g.begin());
  assert.equal(await reopen(false), null);
  assert.equal(protectedReads, 0);
  assert.equal(await reopen(), "synthetic-refresh");
  assert.equal(protectedReads, 1);
});

test("denied biometrics do not loop on foreground, prompts, picker or MFA handoff", () => {
  const gate = automaticUnlock();
  const eligible = {
    enabled: true,
    available: true,
    active: true,
    blocked: false,
  };
  const background = {
    authorized: false,
    remembered: true,
    authenticating: false,
    handoff: false,
    verifying: false,
  };
  assert.equal(gate.take({ ...eligible, active: false }), false);
  assert.equal(gate.take({ ...eligible, blocked: true }), false);
  assert.equal(gate.take(eligible), true);
  assert.equal(gate.pending(), false);
  // Cancellation/denial leaves the password fallback available,
  // but repeated active notifications must not read the protected token again.
  for (let i = 0; i < 3; i++) assert.equal(gate.take(eligible), false);
  for (const exemption of ["authenticating", "handoff", "verifying"]) {
    gate.background({ ...background, [exemption]: true });
    assert.equal(gate.take(eligible), false);
  }
  gate.background(background);
  assert.equal(gate.take(eligible), true);
  assert.equal(gate.take(eligible), false);
});

test("logout cancels pending restore and an unremembered account cannot arm it", () => {
  const gate = automaticUnlock();
  gate.cancel();
  gate.background({
    authorized: false,
    remembered: false,
    authenticating: false,
    handoff: false,
    verifying: false,
  });
  assert.equal(gate.pending(), false);
  assert.equal(
    gate.take({ enabled: true, available: true, active: true, blocked: false }),
    false,
  );
});

test("last business survives cold restoration but is isolated by authenticated user", async () => {
  const { store, g } = setup();
  const warm = businessMemory(store),
    valid = g.begin();
  const authorized = [{ id: "roofing" }, { id: "electrical" }];
  await warm.save("james", "electrical", valid);
  assert.equal(await warm.restore("james", authorized), "electrical");
  const cold = businessMemory(store);
  assert.equal(await cold.restore("james", authorized), "electrical");
  assert.equal(await cold.restore("ahmed", authorized), null);
  await cold.save("ahmed", "roofing", valid);
  assert.equal(await cold.restore("ahmed", authorized), "roofing");
  assert.equal(await cold.restore("james", authorized), "electrical");
});

test("revoked stored business is removed before selection and never authorizes access", async () => {
  const { store, g } = setup(),
    memory = businessMemory(store);
  await memory.save("james", "revoked", g.begin());
  assert.equal(
    await memory.restore("james", [{ id: "one" }, { id: "two" }]),
    null,
  );
  assert.equal(
    await memory.restore("james", [{ id: "revoked" }, { id: "two" }]),
    null,
  );
  assert.equal(
    await memory.restore("james", [{ id: "only-authorized" }]),
    "only-authorized",
  );
  assert.equal(await memory.restore("james", []), null);
  await assert.rejects(memory.restore("", [{ id: "one" }]));
});

test("late business writes after lock are removed and queued current selections win", async () => {
  const { store, g } = setup(),
    memory = businessMemory(store);
  let release;
  const put = store.put;
  store.put = async (k, v) => {
    if (v === "old")
      await new Promise((resolve) => {
        release = resolve;
      });
    await put(k, v);
  };
  const stale = g.begin();
  const first = memory.save("james", "old", stale);
  await new Promise((resolve) => setImmediate(resolve));
  g.invalidate();
  const valid = g.begin();
  const second = memory.save("james", "new", valid);
  release();
  await Promise.all([first, second]);
  assert.equal(
    await memory.restore("james", [{ id: "old" }, { id: "new" }]),
    "new",
  );
});

test("preference storage failures do not poison later restoration", async () => {
  const { store, g } = setup(),
    memory = businessMemory(store);
  const put = store.put;
  store.put = async () => {
    throw Error("device locked");
  };
  await assert.rejects(memory.save("james", "roofing", g.begin()));
  store.put = put;
  await memory.save("james", "roofing", g.begin());
  assert.equal(
    await memory.restore("james", [{ id: "roofing" }, { id: "electrical" }]),
    "roofing",
  );
});

test("interrupted biometric refresh allows one fresh unlock after invalidation", async () => {
  const auto = automaticUnlock(),
    epoch = generation();
  const eligible = {
    enabled: true,
    available: true,
    active: true,
    blocked: false,
  };
  const pending = epoch.begin();
  assert.equal(auto.take(eligible), true);
  const delayed = Promise.resolve().then(() => pending());
  auto.background({
    authorized: false,
    remembered: true,
    authenticating: true,
    refreshingBiometric: true,
    handoff: false,
    verifying: false,
  });
  epoch.invalidate();
  assert.equal(auto.take({ ...eligible, blocked: true }), false);
  assert.equal(await delayed, false);
  assert.equal(auto.take(eligible), true);
  assert.equal(auto.take(eligible), false);
});

test("biometric replacement failure preserves the previous protected token", async () => {
  const { v, store, g, data } = setup();
  await v.save("old", g.begin());
  const put = store.put;
  store.put = async (k, value) => {
    if (k === tokenKey) throw Error("locked");
    return put(k, value);
  };
  await assert.rejects(v.save("rotated", g.begin()), /locked/);
  assert.equal(data.get(tokenKey), "old");
  assert.equal(await v.enabled(), true);
  store.put = put;
  await v.save("rotated", g.begin());
  assert.equal(await v.unlock(), "rotated");
});

test("transient session failures retry once; authorization and MFA failures never retry", async () => {
  const { retrySession } = await import("./session.ts");
  let attempts = 0;
  assert.equal(
    await retrySession(
      async () => {
        if (++attempts === 1)
          throw Object.assign(Error("offline"), {
            name: "AuthRetryableFetchError",
          });
        return "session";
      },
      () => true,
      async () => {},
    ),
    "session",
  );
  assert.equal(attempts, 2);
  for (const message of [
    "ACCESS",
    "Second factor required",
    "Invalid credentials",
  ]) {
    attempts = 0;
    await assert.rejects(
      retrySession(
        async () => {
          attempts++;
          throw Error(message);
        },
        () => true,
        async () => {},
      ),
    );
    assert.equal(attempts, 1);
  }
  attempts = 0;
  await assert.rejects(
    retrySession(
      async () => {
        attempts++;
        throw Error("Network request failed");
      },
      () => true,
      async () => {},
    ),
  );
  assert.equal(attempts, 2);
});

test("logout or background invalidation prevents a delayed session retry", async () => {
  const { retrySession } = await import("./session.ts");
  let attempts = 0,
    valid = true;
  await assert.rejects(
    retrySession(
      async () => {
        attempts++;
        throw Error("Failed to fetch");
      },
      () => valid,
      async () => {
        valid = false;
      },
    ),
  );
  assert.equal(attempts, 1);
});

test("startup overlaps identity and membership reads without releasing unverified businesses", async () => {
  const { accountBusinesses } = await import("./access.ts");
  const calls = [];
  let release;
  const identity = new Promise((resolve) => {
    release = resolve;
  });
  const client = {
    auth: {
      getUser: () => {
        calls.push("identity");
        return identity;
      },
    },
    from(table) {
      const q = {
        select() {
          return q;
        },
        eq() {
          return q;
        },
        throwOnError() {
          calls.push(table);
          return Promise.resolve({ data: [] });
        },
      };
      return q;
    },
  };
  let settled = false;
  const pending = accountBusinesses(client, "synthetic-user").then((v) => {
    settled = true;
    return v;
  });
  await Promise.resolve();
  assert.deepEqual(calls, ["identity", "businesses", "business_members"]);
  assert.equal(settled, false);
  release({ data: { user: { id: "synthetic-user" } }, error: null });
  assert.deepEqual(await pending, []);
});

test("selected workspace avoids enumeration but rejects a newly changed role", async () => {
  const { accountJobs } = await import("./access.ts");
  const calls = [];
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: "synthetic-user" } } }),
    },
    from(table) {
      calls.push(table);
      const q = {
        select() {
          return q;
        },
        eq() {
          return q;
        },
        maybeSingle() {
          return q;
        },
        throwOnError() {
          return Promise.resolve({
            data:
              table === "businesses"
                ? { id: "business", user_id: "other" }
                : [{ role: "viewer" }],
          });
        },
      };
      return q;
    },
  };
  await assert.rejects(
    accountJobs(client, "synthetic-user", "business", {
      id: "business",
      role: "admin",
      name: "Synthetic",
    }),
    /ACCESS/,
  );
  assert.deepEqual(calls, ["businesses", "business_members"]);
});

test("iOS rotation recreates a protected item instead of triggering update authentication", async () => {
  const { store, data } = setup();
  const put = store.put;
  store.put = async (k, value) => {
    if (k === tokenKey) assert.equal(data.has(tokenKey), false);
    await put(k, value);
  };
  const ios = vault(store, { removeBeforeWrite: true });
  await ios.save("old", () => true);
  await ios.save("rotated", () => true);
  assert.equal(await ios.unlock(), "rotated");
  await ios.clear();
  assert.equal(data.size, 0);
});

test("device session resumes without reading the legacy protected token", async () => {
  const { sessionVault, sessionKey } = await import("./session.ts");
  const { store, data } = setup();
  const v = sessionVault(store);
  await v.save("fresh", () => true);
  const get = store.get;
  store.get = async (k) => {
    assert.notEqual(k, tokenKey);
    return get(k);
  };
  assert.equal(await v.enabled(), true);
  assert.equal(await v.unlock(), "fresh");
  assert.equal(data.get(sessionKey), "fresh");
  assert.equal(data.has(markerKey), false);
  assert.equal(data.has(tokenKey), false);
  await v.clear();
  assert.equal(data.size, 0);
});

test("legacy consent permits one migration read and is removed only after durable refresh", async () => {
  const { sessionVault, sessionKey } = await import("./session.ts");
  const { store, data } = setup();
  data.set(tokenKey, "legacy");
  data.set(markerKey, "on");
  const v = sessionVault(store);
  assert.equal(await v.enabled(), true);
  assert.equal(await v.unlock(), "legacy");
  assert.equal(await v.unlock(), null);
  assert.equal(data.get(tokenKey), "legacy");
  const put = store.put;
  store.put = async () => {
    throw Error("locked");
  };
  await assert.rejects(v.save("new", () => true));
  assert.equal(data.get(tokenKey), "legacy");
  store.put = put;
  await v.save("new", () => true);
  assert.equal(await v.unlock(), "new");
  assert.equal(data.get(sessionKey), "new");
  assert.equal(data.has(tokenKey), false);
});

test("unconsented legacy token is never read; failed migration cannot prompt in a loop", async () => {
  const { sessionVault } = await import("./session.ts");
  const { store, data } = setup();
  data.set(tokenKey, "private");
  let reads = 0;
  const get = store.get;
  store.get = async (k) => {
    if (k === tokenKey) {
      reads++;
      throw Error("cancelled");
    }
    return get(k);
  };
  const v = sessionVault(store);
  assert.equal(await v.unlock(), null);
  assert.equal(reads, 0);
  data.set(markerKey, "on");
  await assert.rejects(v.unlock(), /cancelled/);
  assert.equal(await v.unlock(), null);
  assert.equal(reads, 1);
});

test("logout invalidates late device-token writes and clears both generations", async () => {
  const { sessionVault, sessionKey } = await import("./session.ts");
  const { store, data } = setup();
  const v = sessionVault(store);
  let valid = true;
  const put = store.put;
  store.put = async (k, value) => {
    await put(k, value);
    valid = false;
  };
  assert.equal(await v.save("late", () => valid), false);
  assert.equal(data.size, 0);
  data.set(sessionKey, "current");
  data.set(tokenKey, "legacy");
  data.set(markerKey, "on");
  await v.clear();
  assert.equal(data.size, 0);
});

test("native sheets cannot reveal retained content during foreground session validation", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const { default: ts } = await import("typescript");
  const source = readFileSync(
    new URL("../src/field-preview/ScreenSafety.tsx", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  let foreground = true,
    ready = true;
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    createContext: (initial) => ({ initial }),
    useContext: () => ready,
    useSyncExternalStore: () => foreground,
    useLayoutEffect: () => {},
  };
  const exports = {};
  runInNewContext(code, {
    exports,
    require: (id) =>
      id === "react"
        ? React
        : {
            AppState: { currentState: "active" },
            Modal: "Modal",
            View: "View",
          },
    Date,
  });
  assert.equal(exports.PrivacyReady.initial, true);
  const contains = (tree, value) =>
    tree === value ||
    (tree &&
      typeof tree === "object" &&
      Array.isArray(tree.children) &&
      tree.children.some((child) => contains(child, value)));
  assert.equal(
    contains(
      exports.PrivateSheet({ visible: true, children: "private draft" }),
      "private draft",
    ),
    true,
  );
  ready = false;
  assert.equal(
    contains(
      exports.PrivateSheet({ visible: true, children: "private draft" }),
      "private draft",
    ),
    false,
  );
  foreground = false;
  ready = true;
  assert.equal(
    contains(
      exports.PrivateSheet({ visible: true, children: "private draft" }),
      "private draft",
    ),
    false,
  );
  foreground = true;
  assert.equal(
    contains(
      exports.PrivateSheet({ visible: true, children: "private draft" }),
      "private draft",
    ),
    true,
  );
});
