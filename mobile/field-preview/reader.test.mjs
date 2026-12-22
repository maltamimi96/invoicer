import { test } from "node:test";
import assert from "node:assert/strict";
import { readJobs } from "./reader.mjs";
const key = "inv_" + "a".repeat(32);
const job = { number: "WO-1", status: "submitted", scheduled_date: null };
const reply = (rows) =>
  JSON.stringify({
    id: 1,
    jsonrpc: "2.0",
    result: { content: [{ type: "text", text: JSON.stringify(rows) }] },
  });
test("fixed scope and projection for both MCP transports", async () => {
  for (const stream of [true, false]) {
    const { jobs } = await readJobs(key, async (url, opts) => {
      assert.equal(url, "https://www.kireihq.com/api/mcp");
      assert.equal(opts.headers.Authorization, "Bearer " + key);
      assert.equal(opts.redirect, "error");
      assert.deepEqual(JSON.parse(opts.body), {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_work_orders", arguments: { limit: 200 } },
      });
      const message = reply([
        { ...job, property_address: "private", customers: { name: "hidden" } },
      ]);
      return new Response(
        stream ? "event: message\r\ndata: " + message + "\r\n\r\n" : message,
      );
    });
    assert.deepEqual(jobs, [job]);
  }
});
test("rejects invalid key, errors and duplicate jobs; accepts no jobs", async () => {
  let called = false;
  await assert.rejects(
    readJobs("invalid", () => {
      called = true;
    }),
  );
  assert.equal(called, false);
  for (const res of [
    new Response("", { status: 403 }),
    new Response("invalid"),
    new Response(reply([job, job])),
    new Response('{"id":1,"jsonrpc":"2.0","error":{}}'),
  ])
    await assert.rejects(readJobs(key, async () => res));
  assert.deepEqual(
    (await readJobs(key, async () => new Response(reply([])))).jobs,
    [],
  );
});
