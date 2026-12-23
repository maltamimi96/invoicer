import { createMessaging } from "../mobile/field-preview/messaging.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
const t = { kind: "job", id: "bankstown" },
  dest = { kind: "staff", id: "crew" },
  file = {
    name: "a.jpg",
    mime: "image/jpeg",
    bytes: 1,
    uri: "file:///test.jpg",
  },
  remote = { ...file, path: "company/job/bankstown/m/test.jpg" },
  draft = { file, body: "caption", refs: [] };
function setup(role = "owner") {
  const f = {
    live: true,
    uploaded: [],
    rpc: [],
    removed: [],
    downloads: [],
    response: { data: "id" },
  };
  const storage = {
    from(bucket) {
      assert.equal(bucket, "field-chat");
      return {
        upload: async (path, bytes, options) => {
          f.uploaded.push({ path, options });
          f.afterUpload?.();
          return { error: f.uploadError };
        },
        download: async (path) => {
          f.downloads.push(path);
          return { data: new Blob([new Uint8Array(1)]) };
        },
      };
    },
  };
  const client = {
    storage,
    rpc: async (method, args) => {
      f.rpc.push({ method, args });
      return f.response;
    },
  };
  const io = {
    readMedia: async () => new ArrayBuffer(1),
    saveMedia: async () => {
      f.afterSave?.();
      return file;
    },
    cleanupMedia: (x) => f.removed.push(x),
  };
  f.api = createMessaging(
    client,
    "m",
    { id: "company", role },
    () => f.live,
    () => crypto.randomUUID(),
    io,
  );
  return f;
}
test("Viewer writes fail before storage or RPC", async () => {
  const f = setup("viewer");
  for (const action of [
    () => f.api.send(t, draft, "1"),
    () => f.api.react(t, "msg", "👍"),
    () => f.api.forward(t, { file: remote }, dest, "req"),
  ])
    await assert.rejects(action, /ACCESS/);
  assert.equal(f.rpc.length + f.uploaded.length + f.downloads.length, 0);
});
test("Stale session during upload prevents send", async () => {
  const f = setup();
  f.afterUpload = () => {
    f.live = false;
  };
  await assert.rejects(() => f.api.send(t, draft, "1"), /ACCESS/);
  assert.equal(f.rpc.length, 0);
});
test("Storage rejection permits only exact receipt lookup", async () => {
  const f = setup();
  f.uploadError = { status: 403 };
  f.response = { error: { code: "P0002" } };
  await assert.rejects(() => f.api.send(t, draft, "1"), /UPLOAD/);
  assert.equal(f.rpc[0].args.p_receipt_only, true);
  assert.equal(f.rpc[0].args.p_request_id, "1");
});
test("Reused key never overwrites original file", async () => {
  const f = setup();
  await f.api.send(t, draft, "req");
  f.uploadError = { error: "Duplicate", statusCode: 400 };
  await f.api.send(t, draft, "req");
  assert.deepEqual(f.rpc[0], f.rpc[1]);
  assert.deepEqual(f.uploaded[0], f.uploaded[1]);
  assert.equal(f.uploaded[0].options.upsert, false);
});
test("No remote download outside thread or size cap", async () => {
  const f = setup();
  for (const x of [
    { path: "other/job/bankstown/m/test.jpg" },
    { path: "company/job/bankstown/../test.jpg" },
    { bytes: 8388609 },
  ])
    await assert.rejects(
      () => f.api.download(t, { ...remote, ...x }),
      /INVALID/,
    );
  assert.equal(f.downloads.length, 0);
});
test("Cleanup on invalidation after file save", async () => {
  const f = setup();
  f.afterSave = () => {
    f.live = false;
  };
  await assert.rejects(() => f.api.download(t, remote), /ACCESS/);
  assert.deepEqual(f.removed, [file]);
});
test("Forward makes independent copy, drops references and cleans up after denial", async () => {
  const f = setup();
  f.response = { error: { code: "42501" } };
  await assert.rejects(
    () =>
      f.api.forward(
        t,
        { id: "m1", file: remote, refs: [{ kind: "person", id: "ahmed" }] },
        dest,
        "req",
      ),
    /ACCESS/,
  );
  assert.deepEqual(f.removed, [file]);
  assert.deepEqual(f.rpc[0].args.p_refs, []);
  assert.equal(f.uploaded[0].path, "company/staff/crew/m/req.jpg");
});
test("Missing schema is distinct from revoked membership", async () => {
  const f = setup();
  f.response = { error: { code: "PGRST202" } };
  await assert.rejects(() => f.api.alerts(), /UNAVAILABLE/);
  f.response = { error: { code: "42501" } };
  await assert.rejects(() => f.api.alerts(), /ACCESS/);
});
