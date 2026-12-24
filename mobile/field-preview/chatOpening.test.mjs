import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { chatBusiness } from "./access.ts";

// Exercise the production adapters with deferred, synthetic responses. A slow
// dependency must not prevent unrelated requests from starting.
async function adapter(file) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  const code = outputText.replace(
    'from "./access"',
    'from "' + new URL("./access.ts", import.meta.url).href + '"',
  );
  return import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
}
const { jobRoom } = await adapter("./room.ts");
const { staffAPI } = await adapter("./staff.ts");
const tick = () => new Promise((resolve) => setImmediate(resolve));
function setup(overrides = {}) {
  const calls = [];
  const gates = new Map();
  const data = {
    businesses: { id: "biz", user_id: "owner", currency: "AUD" },
    business_members: [{ role: "worker", user_id: "me" }],
    member_profiles: [{ id: "profile", user_id: "me", name: "Test" }],
    work_orders: { number: "1", assigned_to_profile_id: "profile" },
    work_order_assignments: [],
    work_order_updates: [
      { id: "msg", author_user_id: "me", content: "Private" },
    ],
    tasks: [{ id: "task", assignee_user_id: "me", status: "todo" }],
    job_materials: [],
    staff_conversations: [
      {
        id: "group",
        title: "Crew",
        kind: "group",
        staff_conversation_messages: [],
      },
    ],
    staff_conversation_messages: [{ id: "msg", body: "Private" }],
    staff_conversation_participants: [
      { user_id: "me", conversation_id: "group" },
    ],
    visible: { id: "group" },
    ...overrides,
  };
  const client = {
    auth: {
      getUser: async () => {
        calls.push("identity");
        return { data: { user: { id: "me" } } };
      },
    },
    from(table) {
      const filters = {};
      let fields;
      const q = {
        select(v) {
          fields = v;
          return q;
        },
        eq(k, v) {
          filters[k] = v;
          return q;
        },
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: () => q,
        throwOnError: () => q,
        overrideTypes: () => q,
        then(resolve, reject) {
          const key =
            table === "staff_conversations" && fields === "id"
              ? "visible"
              : table;
          calls.push(key);
          assert.equal(
            table === "businesses" ? filters.id : filters.business_id,
            "biz",
          );
          if (table === "job_materials") assert(!fields.includes("unit_cost"));
          if (table === "staff_conversation_messages")
            assert.equal(filters.conversation_id, "group");
          if (table === "tasks") assert.equal(filters.assignee_user_id, "me");
          return Promise.resolve(gates.get(key))
            .then(() => ({ data: data[key] }))
            .then(resolve, reject);
        },
      };
      return q;
    },
  };
  let live = true;
  const business = { id: "biz", role: "worker" };
  const args = [client, "me", business, () => live, () => "id"];
  return {
    client,
    business,
    calls,
    room: jobRoom(...args),
    staff: staffAPI(...args),
    close: () => {
      live = false;
    },
    hold(key) {
      let release;
      gates.set(
        key,
        new Promise((done) => {
          release = done;
        }),
      );
      return release;
    },
  };
}
test("job conversation is ready before workspace reads, with current assignment", async () => {
  const f = setup(),
    release = f.hold("tasks"),
    profiles = f.hold("member_profiles");
  const ready = [];
  const pending = f.room.load("job", (x) => ready.push(x));
  await tick();
  assert(
    f.calls.includes("work_order_updates") && f.calls.includes("work_orders"),
  );
  assert.equal(ready.length, 0);
  profiles();
  await tick();
  assert.equal(ready[0].messages[0].content, "Private");
  assert(f.calls.includes("job_materials"));
  release();
  assert.equal((await pending).tasks[0].id, "task");
});
test("unassigned, expired and changed roles never publish the early conversation", async () => {
  for (const delta of [
    { work_orders: {} },
    { business_members: [] },
    { business_members: [{ role: "admin" }] },
  ]) {
    const f = setup(delta);
    await assert.rejects(
      f.room.load("job", () => assert.fail()),
      /ACCESS/,
    );
  }
  const f = setup(),
    release = f.hold("work_orders");
  const pending = f.room.load("job", () => assert.fail());
  await tick();
  f.close();
  release();
  await assert.rejects(pending, /ACCESS/);
});
test("direct and group opening shares one verification and overlaps directory with messages", async () => {
  const f = setup(),
    release = f.hold("staff_conversations");
  const pending = f.staff.open("group");
  await tick();
  assert(f.calls.includes("staff_conversation_messages"));
  assert(f.calls.includes("visible"));
  assert.equal(f.calls.filter((x) => x === "identity").length, 1);
  release();
  const [dir, rows] = await pending;
  assert.equal(dir.threads[0].title, "Crew");
  assert.equal(rows[0].body, "Private");
});
test("revoked participants and late responses after workspace exit stay closed", async () => {
  await assert.rejects(setup({ visible: null }).staff.open("group"), /ACCESS/);
  const f = setup(),
    release = f.hold("visible");
  const pending = f.staff.open("group");
  await tick();
  f.close();
  release();
  await assert.rejects(pending, /ACCESS/);
});
test("selected business checks reject ambiguous membership, mismatched identity, wrong company and missing MFA", async () => {
  const f = setup();
  await assert.rejects(
    chatBusiness(f.client, "another", f.business),
    /Sign in again/,
  );
  await assert.rejects(
    setup({
      business_members: [{ role: "worker" }, { role: "worker" }],
    }).staff.open("group"),
    /ACCESS/,
  );
  await assert.rejects(
    setup({ businesses: { id: "other", user_id: "me" } }).staff.open("group"),
    /ACCESS/,
  );
  f.client.auth.getUser = async () => ({
    data: { user: { id: "me", factors: [{ status: "verified" }] } },
  });
  f.client.auth.mfa = {
    getAuthenticatorAssuranceLevel: async () => ({
      data: { currentLevel: "aal1" },
    }),
  };
  await assert.rejects(f.staff.open("group"), /Second factor/);
});

test("scoped chat reads overlap verification but never display until access is confirmed", async () => {
  for (const kind of ["staff", "job"]) {
    const f = setup(),
      release = f.hold("businesses");
    let displayed = false;
    const work =
      kind === "staff"
        ? f.staff.open("group")
        : f.room.load("job", () => (displayed = true));
    await tick();
    assert(
      f.calls.includes(
        kind === "staff" ? "staff_conversation_messages" : "work_orders",
      ),
    );
    assert(!displayed);
    f.close();
    release();
    await assert.rejects(work, /ACCESS/);
  }
});

test("chat refresh skips workspace tools and staff directory and rechecks the selected thread", async () => {
  const f = setup();
  const checks = [];
  f.client.rpc = async (name, args) => {
    checks.push([name, args]);
    return { data: [], error: null };
  };
  const [job, staff] = await Promise.all([
    f.room.transcript("site"),
    f.staff.messages("group"),
  ]);
  assert.equal(job[0].content, "Private");
  assert.equal(staff[0].body, "Private");
  assert.deepEqual(checks, [
    [
      "field_message_details",
      {
        p_business_id: "biz",
        p_thread_id: "site",
        p_kind: "job",
        p_message_ids: [],
      },
    ],
  ]);
  assert.ok(f.calls.includes("visible"));
  assert.equal(f.calls.filter((v) => v === "identity").length, 2);
  for (const table of [
    "tasks",
    "job_materials",
    "member_profiles",
    "staff_conversation_participants",
    "staff_conversations",
  ]) {
    assert.ok(!f.calls.includes(table), table);
  }
});

test("a revoked job, removed participant, or outdated session cannot refresh a transcript", async () => {
  const f = setup({ visible: null });
  f.client.rpc = async () => ({ error: { code: "42501" } });
  await assert.rejects(f.room.transcript("site"), /ACCESS/);
  await assert.rejects(f.staff.messages("group"), /ACCESS/);
  const g = setup();
  const release = g.hold("work_order_updates");
  const request = g.room.transcript("site");
  await tick();
  g.close();
  release();
  await assert.rejects(request, /ACCESS/);
});

test("fast job reads ignore supplied names and reuse only the selected job's profiles", async () => {
  const f = setup({
    work_order_updates: [
      { id: "a", author_user_id: "other", author_name: "Manager" },
      { id: "b", author_user_id: "me", author_name: "Manager" },
    ],
  });
  f.client.rpc = async () => ({ data: [], error: null });
  await f.room.load("site");
  const rows = await f.room.transcript("site");
  assert.equal(rows.find((m) => m.id === "a").author, "Team member");
  assert.equal(rows.find((m) => m.id === "b").author, "Test");
  const elsewhere = await f.room.transcript("elsewhere");
  assert.ok(elsewhere.every((m) => m.author === "Team member"));
});
