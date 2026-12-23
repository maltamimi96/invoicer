import { portraitAPI, thumbnail } from "./portraits.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { photoMetadata, maxAttachmentBytes } from "./photo.ts";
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
