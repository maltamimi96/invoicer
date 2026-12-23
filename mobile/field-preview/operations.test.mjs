import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Resolve Metro's extensionless import in Node without contacting a backend.
const src = readFileSync(new URL("./room.ts", import.meta.url), "utf8");
const moduleURL = new URL("./access.ts", import.meta.url).href;
const code = ts
  .transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  })
  .outputText.replace('from "./access"', 'from "' + moduleURL + '"');
const { jobRoom } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);

function fixture(role, reply = () => ({ data: true })) {
  const calls = [];
  let live = true;
  const room = jobRoom(
    {
      rpc: async (fn, args) => {
        calls.push([fn, args]);
        return reply();
      },
    },
    "me",
    { id: "business", role },
    () => live,
    () => "request",
  );
  return {
    calls,
    room,
    invalidate() {
      live = false;
    },
  };
}

test("scopes operations to the selected business and preserves the receipt retry key", async () => {
  for (const role of ["admin", "owner"]) {
    const { room, calls } = fixture(role, () => ({ data: { orders: [] } }));
    const body = { key: "retry-id", quantity: 5, order_id: "order" };
    for (let i = 0; i < 2; i++) await room.purchasing("job", "receive", body);
    assert.deepEqual(calls[0], [
      "field_purchasing",
      {
        p_job_id: "job",
        p_business_id: "business",
        p_action: "receive",
        p_payload: body,
      },
    ]);
    assert.deepEqual(calls[1], calls[0]);
    await assert.rejects(room.purchasing("job", "send", {}), /INVALID/);
    assert.equal(calls.length, 2);
  }
});
test("crew have no purchasing controls and cannot reschedule or move files", async () => {
  for (const role of ["worker", "editor", "viewer"]) {
    const { room, calls } = fixture(role);
    assert.equal(room.purchasing, undefined);
    if (role === "worker") {
      await assert.rejects(room.dispatch("job", "save", {}), /ACCESS/);
      await room.setDone("job", "task", "version", true);
      assert.deepEqual(calls.pop(), [
        "field_dispatch",
        {
          p_business_id: "business",
          p_job_id: "job",
          p_action: "task",
          p_payload: { id: "task", updated_at: "version", done: true },
        },
      ]);
    } else assert.equal(room.dispatch, undefined);
    await assert.rejects(room.files("job", "move", {}), /ACCESS/);
    assert.equal(calls.length, 0);
    await room.files("job", "load", {});
    assert.equal(calls[0][0], "field_job_files");
  }
});
test("reject responses after switching business, including previously allowed results", async () => {
  const f = fixture("admin", () => {
    f.invalidate();
    return { data: { orders: [] } };
  });
  await assert.rejects(f.room.purchasing("job", "load", {}), /ACCESS/);
  await assert.rejects(f.room.files("job", "load", {}), /ACCESS/);
  assert.equal(f.calls.length, 1);
});
test("the UI distinguishes revoked, unavailable, stale and invalid operations", async () => {
  for (const [code, expected] of Object.entries({
    42501: "ACCESS",
    PGRST202: "UNAVAILABLE",
    PT409: "CONFLICT",
    40001: "CONFLICT",
    22023: "INVALID",
  })) {
    const { room } = fixture("owner", () => ({
      error: { code, message: "internal" },
      data: null,
    }));
    await assert.rejects(room.dispatch("job", "load", {}), {
      message: expected,
    });
  }
});

function olderServer({
  owner = true,
  visible = true,
  code = "PGRST202",
  expires = false,
} = {}) {
  const calls = [];
  let active = true;
  const client = {
    rpc: async (fn, params) => {
      calls.push([fn, params.p_action]);
      return { error: { code } };
    },
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from: (table) => {
      const conditions = {};
      const query = {
        select: () => query,
        eq: (k, v) => {
          conditions[k] = v;
          return query;
        },
        maybeSingle: () => query,
        throwOnError: async () => {
          calls.push([table, conditions]);
          if (table === "businesses")
            return { data: owner ? [{ id: "business", name: "Test" }] : [] };
          if (table === "business_members") return { data: [] };
          assert.equal(table, "work_orders");
          if (expires) active = false;
          return { data: visible ? { id: "job" } : null };
        },
      };
      return query;
    },
  };
  const room = jobRoom(
    client,
    "me",
    { id: "business", role: "owner" },
    () => active,
    () => "key",
  );
  return { room, calls };
}
test("older server allows a local worksheet only after authenticated business and job checks", async () => {
  const { room, calls } = olderServer();
  await assert.rejects(
    room.purchasing("job", "load", {}),
    /^Error: WORKSHEET_ONLY$/,
  );
  assert.deepEqual(calls.at(-1), [
    "work_orders",
    { business_id: "business", id: "job" },
  ]);
  for (const opts of [
    { owner: false },
    { visible: false },
    { expires: true },
    { code: "42501" },
  ]) {
    await assert.rejects(
      olderServer(opts).room.purchasing("job", "load", {}),
      /ACCESS/,
    );
  }
});
test("unavailable writes, internal SQL failures and network errors cannot open the older-server worksheet", async () => {
  for (const action of [
    "offer",
    "draft",
    "approve",
    "ordered",
    "receive",
    "cancel",
    "use",
  ]) {
    const { room, calls } = olderServer();
    await assert.rejects(room.purchasing("job", action, {}), /UNAVAILABLE/);
    assert.equal(calls.length, 1);
  }
  await assert.rejects(
    olderServer({ code: "42883" }).room.purchasing("job", "load", {}),
    /UNAVAILABLE/,
  );
  await assert.rejects(
    olderServer({ code: "CONNECTION" }).room.purchasing("job", "load", {}),
    /REQUEST/,
  );
});
