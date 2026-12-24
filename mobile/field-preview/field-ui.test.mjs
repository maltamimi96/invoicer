import { portraitAPI, thumbnail } from "./portraits.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { photoMetadata, maxAttachmentBytes, recentMedia } from "./photo.ts";
import { boundedLogo, staticLogo, maxLogoSize } from "./logo.ts";
import { swipeIntent, swipeRelease } from "../src/field-preview/swipeRules.ts";
import { accountBusinesses, accountJobs, publicArtwork } from "./access.ts";

test("picker respects the selected copy's bytes even with a stale HEIC name", () => {
  const jpeg = Uint8Array.of(255, 216, 255, 224).buffer;
  assert.deepEqual(photoMetadata(jpeg, "Site.HEIC"), {
    mime: "image/jpeg",
    name: "Site.jpg",
    bytes: 4,
  });
  assert.equal(
    photoMetadata(
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10).buffer,
      "IMG.HEIF",
    ).name,
    "IMG.png",
  );
  assert.throws(() =>
    photoMetadata(new TextEncoder().encode("....ftypheic").buffer, "image.jpg"),
  );
  assert.throws(() =>
    photoMetadata(new ArrayBuffer(maxAttachmentBytes + 1), "large.jpg"),
  );
});
test("legacy vector logos allow path artwork but no linked resources or scripts", () => {
  const xml =
    '<svg viewBox="0 0 12 12"><style>.a{fill:#163854}</style><path class="a" d="M1 1h8v8Z"/></svg>';
  assert.equal(staticLogo('<?xml version="1.0"?>' + xml), xml);
  for (const content of [
    '<image href="https://other.invalid/logo"/>',
    "<script/>",
    '<g onload="alert()"/>',
    "<foreignObject/>",
    "<style>@import url(other);</style>",
    '<path fill="url(https://other.invalid)"/>',
    '<use href="#loop"/>',
    "<g>".repeat(50),
    "x".repeat(maxLogoSize),
  ])
    assert.equal(staticLogo("<svg>" + content + "</svg>"), null);
});
test("business logos for owners and staff are confined to the configured public bucket", async () => {
  const base = "https://example.invalid/storage/v1/object/public/logos/";
  const rows = [
    { id: "a", name: "A", logo_url: base + "a/logo.svg" },
    { id: "b", name: "B", logo_url: base + "b/logo.png" },
    {
      id: "c",
      name: "C",
      logo_url: "https://other.invalid/storage/v1/object/public/logos/file.png",
    },
  ];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "fixture" } } }) },
    storage: {
      from: () => ({
        getPublicUrl: () => ({ data: { publicUrl: base + "asset" } }),
      }),
    },
    from(table) {
      let staff = false;
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        in() {
          staff = true;
          return this;
        },
        throwOnError: async () => ({
          data:
            table === "business_members"
              ? [{ business_id: "b", role: "worker" }]
              : staff
                ? [rows[1]]
                : [rows[0], rows[2]],
        }),
      };
    },
  };
  const list = await accountBusinesses(client, "fixture");
  assert.deepEqual(
    list.map((b) => b.logo_url),
    [rows[0].logo_url, undefined, rows[1].logo_url],
  );
});

test("unknown and oversized vector bodies are refused before decoding", () => {
  for (const length of [
    null,
    "",
    "0",
    "-8",
    "invalid",
    String(maxLogoSize + 1),
  ])
    assert.equal(boundedLogo(length), false);
  assert.equal(boundedLogo(String(maxLogoSize)), true);
});

test("job and staff images require the exact origin and the relevant public bucket", () => {
  const base = "https://assets.invalid/storage/v1/object/public/";
  const client = {
    storage: {
      from: (bucket) => ({
        getPublicUrl: () => ({ data: { publicUrl: base + bucket + "/asset" } }),
      }),
    },
  };
  for (const bucket of ["logos", "work-order-photos"]) {
    const photo = base + bucket + "/fixture/site.jpg";
    assert.equal(publicArtwork(client, photo, bucket), photo);
    for (const invalid of [
      null,
      photo.replace("assets.invalid", "foreign.invalid"),
      photo.replace("public", "authenticated"),
      photo.replace(bucket, "another"),
      "file:///test.jpg",
    ])
      assert.equal(publicArtwork(client, invalid, bucket), undefined);
  }
});

test("swipes respect scrolling, holds, disabled actions and a deliberate release", () => {
  for (const direction of [1, -1]) {
    assert.equal(swipeIntent(5 * direction, 0, 25, true, true), "wait");
    assert.equal(swipeIntent(90 * direction, 11, 50, true, true), "fail");
    assert.equal(swipeIntent(90 * direction, 0, 351, true, true), "fail");
    assert.equal(swipeIntent(16 * direction, 0, 99, true, true), "activate");
    const disabled = [direction < 0, direction > 0];
    assert.equal(swipeIntent(20 * direction, 0, 42, ...disabled), "fail");
    assert.equal(swipeRelease(120 * direction, 0, ...disabled), 0);
    assert.equal(swipeRelease(83 * direction, 0, true, true), 0);
    assert.equal(swipeRelease(84 * direction, 0, true, true), direction);
    assert.equal(swipeRelease(90 * direction, 60, true, true), 0);
  }
  assert.equal(swipeRelease(NaN, 0, true, true), 0);
  assert.equal(swipeIntent(20, Infinity, 10, true, true), "fail");
});

test("job covers follow the worker assignment and trusted origin", async () => {
  const base = "https://assets.invalid/storage/v1/object/public/";
  const cover = base + "work-order-photos/fixture/job.png";
  const data = {
    business_members: [{ business_id: "b", role: "worker" }],
    member_profiles: [{ id: "p" }],
    work_order_assignments: [],
    work_orders: ["p", "other"].map((id) => ({
      id,
      assigned_to_profile_id: id,
      cover,
      work_order_updates: [],
    })),
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    storage: {
      from: (bucket) => ({
        getPublicUrl: () => ({ data: { publicUrl: base + bucket + "/asset" } }),
      }),
    },
    from(table) {
      let rows = data[table] ?? [];
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        in() {
          if (table === "businesses") rows = [{ id: "b", name: "Team" }];
          return this;
        },
        throwOnError: async () => ({ data: rows }),
      };
    },
  };
  const read = async () => (await accountJobs(client, "u", "b")).jobs;
  assert.deepEqual(
    (await read()).map((j) => [j.id, j.cover]),
    [["p", cover]],
  );
  data.work_orders[0].cover = cover.replace(
    "assets.invalid",
    "elsewhere.invalid",
  );
  assert.equal((await read())[0].cover, undefined);
  data.member_profiles = [];
  assert.deepEqual(await read(), []);
});

const photoPNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==";
test("private portrait requires a bounded square raster and strips native base64 line wrapping", () => {
  assert.equal(
    thumbnail(photoPNG.slice(0, 28) + "\r\n" + photoPNG.slice(28)),
    photoPNG,
  );
  for (const invalid of [
    null,
    "file:///library/a.png",
    "data:image/png;base64," + photoPNG,
    "X".repeat(400000),
    photoPNG.replace("AAAAEAAAABC", "AAAgEAAAABC"),
  ])
    assert.throws(() => thumbnail(invalid));
});

test("portraits read by exact business, member and revision. Writes stay self-only, stale responses are discarded", async () => {
  let live = true;
  const calls = [];
  const table = {
    select() {
      return this;
    },
    single() {
      return this;
    },
    maybeSingle() {
      return this;
    },
    eq(key, value) {
      calls.push([key, value]);
      return this;
    },
    upsert(row) {
      calls.push(row);
      return this;
    },
    delete() {
      calls.push("delete");
      return this;
    },
    async throwOnError() {
      return {
        data: { business_id: "b", user_id: "me", png_base64: photoPNG },
      };
    },
  };
  const api = portraitAPI(
    {
      from(name) {
        assert.equal(name, "field_member_portraits");
        return table;
      },
    },
    "me",
    "b",
    () => live,
  );
  assert.equal(
    await api.read("peer", "t1"),
    "data:image/png;base64," + photoPNG,
  );
  assert.deepEqual(calls.splice(0), [
    ["business_id", "b"],
    ["user_id", "peer"],
    ["updated_at", "t1"],
  ]);
  await api.save(photoPNG);
  assert.deepEqual(calls.splice(0), [
    { business_id: "b", user_id: "me", png_base64: photoPNG },
  ]);
  await api.save(null);
  assert.deepEqual(calls.splice(0), [
    "delete",
    ["business_id", "b"],
    ["user_id", "me"],
  ]);
  const stale = api.read("peer", "t1");
  live = false;
  await assert.rejects(stale, /ACCESS/);
  await assert.rejects(api.save(photoPNG), /ACCESS/);
});

import {
  inView,
  receiptLabel,
  typingLabel,
  receiptTicks,
} from "../src/field-preview/activityRules.ts";
import { createMessaging } from "./messaging.ts";

test("receipts distinguish partial group progress and never infer seen from delivery", () => {
  const row = { id: "m", seen: 0, total: 2, delivered: 0 };
  assert.equal(receiptLabel(), "Sent");
  assert.equal(receiptLabel(row), "Sent");
  assert.equal(receiptLabel({ ...row, delivered: 1 }), "Delivered to 1 of 2");
  assert.equal(receiptLabel({ ...row, delivered: 2 }), "Delivered");
  assert.equal(
    receiptLabel({ ...row, delivered: 2, seen: 1 }),
    "Seen by 1 of 2",
  );
  assert.equal(receiptLabel({ ...row, delivered: 2, seen: 2 }), "Seen");
  assert.equal(receiptLabel({ ...row, seen: 2 }), "Sent");
  assert.equal(receiptLabel({ ...row, total: 0 }), "Sent");
});

test("only a substantial visible portion counts, including oversized messages", () => {
  assert.ok(inView(0, 40, 0, 500));
  assert.ok(!inView(481, 40, 0, 500));
  assert.ok(!inView(10, 80, 46, 480));
  assert.ok(inView(10, 80, 42, 480));
  assert.ok(inView(0, 1200, 100, 280));
  assert.ok(!inView(0, 110, 0, 0));
  assert.ok(!inView(0, NaN, 0, 250));
});

test("typing has one anonymous accessible label and no displayed names", () => {
  assert.equal(typingLabel([]), "");
  assert.equal(typingLabel(["a", "b"]), "Typing…");
});
test("ticks require complete valid receipts for every recipient", () => {
  const row = { id: "m", total: 2, delivered: 1, seen: 1 };
  assert.equal(receiptTicks(), "sent");
  assert.equal(receiptTicks(row), "sent");
  assert.equal(receiptTicks({ ...row, delivered: 2 }), "delivered");
  assert.equal(receiptTicks({ ...row, delivered: 2, seen: 2 }), "read");
  assert.equal(receiptTicks({ ...row, delivered: 2, seen: 3 }), "sent");
  assert.equal(
    receiptTicks({ ...row, delivered: 0, seen: 0, total: 0 }),
    "sent",
  );
});

test("status RPC transmits no draft, separates alert delivery and seen, rejects stale sessions and viewer typing", async () => {
  let active = true;
  const calls = [];
  const make = (role) =>
    createMessaging(
      {
        rpc: async (name, args) => {
          calls.push({ name, args });
          return { data: { typing: [], receipts: [], latest_id: null } };
        },
      },
      "self",
      { role, id: "b" },
      () => active,
      () => "",
      {},
    );
  const target = { id: "t", kind: "staff" };
  const req = {
    mine: ["m"],
    typing: true,
    delivered: ["d"],
    seen: [],
    body: "private draft",
  };
  await assert.rejects(make("viewer").status(target, req), /ACCESS/);
  assert.equal(calls.length, 0);
  const worker = make("worker");
  await worker.status(target, req);
  await worker.delivered(["a"]);
  assert.deepEqual(calls, [
    {
      name: "field_chat_status",
      args: {
        p_business_id: "b",
        p_kind: "staff",
        p_thread_id: "t",
        p_message_ids: ["m"],
        p_delivered: ["d"],
        p_seen: [],
        p_typing: true,
      },
    },
    {
      name: "field_chat_delivered",
      args: { p_business_id: "b", p_alert_ids: ["a"] },
    },
  ]);
  const delayed = worker.status(target, req);
  active = false;
  await assert.rejects(delayed, /ACCESS/);
});

test("recent photo previews include gallery-size images and bound automatic transfers per window", () => {
  const item = (mime, bytes) => ({ file: { mime, bytes } });
  const jpeg = item("image/jpeg", maxAttachmentBytes);
  const png = item("image/png", 4 * 1024 * 1024);
  const voice = item("audio/mp4", 300);
  const pdf = item("application/pdf", 500);
  assert.deepEqual(recentMedia([voice, png, jpeg, pdf]), [jpeg, png]);
  assert.deepEqual(recentMedia([jpeg, voice, pdf]), [jpeg, voice]);
  assert.deepEqual(recentMedia([jpeg, ...Array(10).fill({})]), []);
  assert.equal(recentMedia(Array(10).fill(item("image/jpeg", 150))).length, 3);
  assert.deepEqual(
    recentMedia([
      item("image/jpeg", maxAttachmentBytes + 1),
      item("image/png", 0),
      item("audio/mp4", maxAttachmentBytes),
      item("image/svg+xml", 40),
      pdf,
    ]),
    [],
  );
});

test("lost photo acknowledgement retries the same private object and uses the actual server message ID", async () => {
  const file = {
    ...photoMetadata(Uint8Array.of(255, 216, 255, 224).buffer, "Site.HEIC"),
    uri: "file:///fixture",
  };
  const target = { kind: "staff", id: "group" };
  const draft = { file, body: "Check this", refs: [] };
  const uploads = [],
    requests = [];
  let saved;
  const api = createMessaging(
    {
      storage: {
        from: (b) => {
          assert.equal(b, "field-chat");
          return {
            upload: async (path, bytes, options) => {
              assert.equal(options.upsert, false);
              uploads.push(path);
              return {
                error: uploads.length === 1 ? null : { statusCode: 409 },
              };
            },
          };
        },
      },
      rpc: async (name, args) => {
        assert.equal(name, "field_send_message");
        assert.equal(args.p_business_id, "biz");
        requests.push(args);
        if (!saved) {
          saved = args;
          throw Error("lost response");
        }
        assert.deepEqual(args, saved);
        return { data: "server-message-id" };
      },
    },
    "sender",
    { id: "biz", role: "worker" },
    () => true,
    () => "",
    { readMedia: async () => new ArrayBuffer(4) },
  );
  await assert.rejects(api.send(target, draft, "same-key"), /lost response/);
  const result = await api.send(target, draft, "same-key");
  assert.equal(result.id, "server-message-id");
  assert.equal(result.file.path, "biz/staff/group/sender/same-key.jpg");
  assert.equal(result.file.uri, undefined);
  assert.equal(requests.length, 2);
  assert.deepEqual(uploads, [result.file.path, result.file.path]);
});

test("private preview rejects the wrong business or thread, missing access, invalid lengths and late downloads", async () => {
  let active = true;
  const purged = [];
  const obj = {
    path: "biz/job/roof/sender/key.png",
    name: "Roof.png",
    mime: "image/png",
    bytes: 8,
  };
  const t = { kind: "job", id: "roof" };
  let loads = 0;
  const api = createMessaging(
    {
      storage: {
        from: () => ({
          download: async () => {
            loads++;
            return { data: new Blob([new Uint8Array(8)]) };
          },
        }),
      },
    },
    "self",
    { id: "biz", role: "viewer" },
    () => active,
    () => "",
    {
      saveMedia: async () => {
        active = false;
        return { uri: "local" };
      },
      cleanupMedia: (f) => purged.push(f.uri),
    },
  );
  await assert.rejects(
    api.send(t, { file: obj, body: "", refs: [] }, "k"),
    /ACCESS/,
  );
  await assert.rejects(
    api.download(t, { ...obj, path: "other/job/roof/s/key.png" }),
    /INVALID/,
  );
  await assert.rejects(api.download({ ...t, id: "second" }, obj), /INVALID/);
  await assert.rejects(api.download(t, { ...obj, bytes: 8388609 }), /INVALID/);
  assert.equal(loads, 0);
  await assert.rejects(api.download(t, { ...obj, bytes: 9 }), /REQUEST/);
  await assert.rejects(api.download(t, obj), /ACCESS/);
  assert.deepEqual(purged, ["local"]);
  await assert.rejects(api.download(t, obj), /ACCESS/);
  assert.equal(loads, 2);
});

test("foreground checks read only one scoped ID, independent of push, typing or receipts", async () => {
  for (const kind of ["job", "staff"]) {
    const calls = [];
    const query = {
      from(t) {
        calls.push(t);
        return this;
      },
      select(s) {
        calls.push(s);
        return this;
      },
      eq(k, v) {
        calls.push([k, v]);
        return this;
      },
      order(k, o) {
        calls.push([k, o.ascending]);
        return this;
      },
      limit(n) {
        calls.push(n);
        return { data: [{ id: "new" }] };
      },
    };
    const api = createMessaging(
      query,
      "self",
      { id: "biz", role: "viewer" },
      () => true,
      () => "",
      {},
    );
    assert.equal(await api.latestId({ kind, id: "visible" }), "new");
    assert.deepEqual(calls, [
      kind === "job" ? "work_order_updates" : "staff_conversation_messages",
      "id",
      ["business_id", "biz"],
      [kind === "job" ? "work_order_id" : "conversation_id", "visible"],
      ["created_at", false],
      ["id", true],
      1,
    ]);
  }
});
test("foreground checks discard late IDs and propagate revoked access", async () => {
  let live = true;
  const target = { kind: "staff", id: "t" };
  const query = {
    from() {
      return this;
    },
    select() {
      return this;
    },
    eq() {
      return this;
    },
    order() {
      return this;
    },
    limit() {
      return { data: [], error: { code: "42501" } };
    },
  };
  const api = createMessaging(
    query,
    "self",
    { id: "biz", role: "worker" },
    () => live,
    () => "",
    {},
  );
  await assert.rejects(api.latestId(target), /ACCESS/);
  query.limit = () => ({ data: [] });
  assert.equal(await api.latestId(target), null);
  query.limit = () => ({ data: [{}] });
  await assert.rejects(api.latestId(target), /REQUEST/);
  query.limit = () => ({ data: [{ id: "private" }] });
  const late = api.latestId(target);
  live = false;
  await assert.rejects(late, /ACCESS/);
});

function simulatedFeed() {
  const channels = [];
  let valid = true;
  const api = createMessaging(
    {
      channel(name) {
        const live = {
          name,
          on(type, filter, receive) {
            if (type === "system") this.notice = receive;
            else Object.assign(this, { type, filter, receive });
            return this;
          },
          subscribe(report) {
            this.report = report;
            return this;
          },
        };
        channels.push(live);
        return live;
      },
      async removeChannel(channel) {
        channel.removed = true;
        channel.report("CLOSED");
      },
    },
    "member",
    { id: "business", role: "worker" },
    () => valid,
    () => "",
    {},
  );
  return {
    channels,
    watch: api.watch,
    revoke: () => {
      valid = false;
    },
  };
}

test("one signed-in signal feed routes scoped invalidations without payloads, with no stale callbacks", () => {
  const { watch, channels, revoke } = simulatedFeed();
  const inbox = [],
    thread = [];
  const closeInbox = watch((e) => inbox.push(e));
  const live = channels[0];
  assert.equal(live.type, "postgres_changes");
  assert.deepEqual(live.filter, {
    table: "field_chat_signals",
    schema: "public",
    event: "*",
    filter: "business_id=eq.business",
  });
  live.report("SUBSCRIBED");
  live.notice({ extension: "broadcast", status: "ok" });
  assert.deepEqual(inbox, []);
  live.notice({ extension: "postgres_changes", status: "ok" });
  const closeThread = watch((e) => thread.push(e));
  assert.equal(channels.length, 1);
  const row = {
    business_id: "business",
    kind: "job",
    thread_id: "job1",
    nonce: "n1",
    event: "message",
    unexpected: "private",
  };
  for (const patch of [
    { business_id: "another" },
    { kind: "other" },
    { event: "unknown" },
    { nonce: null },
    { thread_id: "" },
  ])
    live.receive({ eventType: "INSERT", new: { ...row, ...patch } });
  live.receive({ eventType: "DELETE", new: row });
  live.receive({ eventType: "INSERT", new: row });
  live.receive({ eventType: "UPDATE", new: row });
  assert.deepEqual(inbox, [
    { event: "ready" },
    { kind: "job", id: "job1", event: "message" },
  ]);
  assert.deepEqual(thread, inbox);
  closeThread();
  assert.equal(live.removed, undefined);
  for (const event of ["typing", "receipt"])
    live.receive({
      eventType: "UPDATE",
      new: { ...row, kind: "staff", nonce: event, event },
    });
  assert.equal(thread.length, 2);
  assert.equal(inbox.length, 4);
  revoke();
  live.receive({ eventType: "UPDATE", new: { ...row, nonce: "late" } });
  closeInbox();
  assert.equal(live.removed, true);
  assert.equal(inbox.length, 4);
});

test("socket failures trigger a bounded rejoin, resync on ready, and cancellation on background", async () => {
  const { watch, channels } = simulatedFeed();
  const states = [];
  const close = watch((e) => states.push(e.event));
  channels[0].report("SUBSCRIBED");
  channels[0].notice({ extension: "postgres_changes", status: "ok" });
  channels[0].report("CHANNEL_ERROR");
  assert.equal(channels[0].removed, true);
  channels[0].report("SUBSCRIBED");
  assert.deepEqual(states, ["ready", "offline"]);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(channels.length, 2);
  assert.notEqual(channels[0].name, channels[1].name);
  channels[1].notice({ extension: "postgres_changes", status: "ok" });
  channels[1].report("SUBSCRIBED");
  assert.deepEqual(states, ["ready", "offline", "ready"]);
  channels[1].report("TIMED_OUT");
  close();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(channels.length, 2);
});

test("a database listener can recover after join without reconnecting the whole socket", () => {
  const { watch, channels } = simulatedFeed();
  const events = [];
  const close = watch((e) => events.push(e.event));
  const live = channels[0];
  live.report("SUBSCRIBED");
  for (const status of ["ok", "ok", "error", "error", "ok"])
    live.notice({ extension: "postgres_changes", status });
  assert.deepEqual(events, ["ready", "offline", "ready"]);
  assert.equal(channels.length, 1);
  close();
});
