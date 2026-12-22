import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { project } from "./snapshot.mjs";
const dir = process.argv[2];
const { jobs } = project(JSON.parse(readFileSync(dir + "/jobs.json")));
const link = readFileSync(dir + "/link", "utf8").trim();
const url = new URL(link);
assert.equal((await fetch(url.origin)).status, 404);
assert.equal((await fetch(url, { method: "POST" })).status, 404);
assert(!(await (await fetch(url)).text()).includes(jobs[0].number));
assert.throws(() =>
  project({ asOf: new Date().toISOString(), jobs: [jobs[0], jobs[0]] }),
);
assert.deepEqual(
  project({
    asOf: new Date().toISOString(),
    jobs: [{ ...jobs[0], customers: "omitted" }],
  }).jobs,
  [jobs[0]],
);
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 412]) {
    const p = await browser.newPage({
      viewport: { width, height: 800 },
      isMobile: true,
      hasTouch: true,
    });
    p.setDefaultTimeout(3500);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("**/*", (r) =>
      r.request().url().split("#")[0] === link.split("#")[0]
        ? r.continue()
        : r.abort(),
    );
    await p.goto(link);
    assert.deepEqual(errors, []);
    const cards = p.locator(".jobCard");
    assert.equal(await cards.count(), jobs.length);
    for (const f of ["active", "completed", "draft", "all"]) {
      await p.tap("[data-filter=" + f + "]");
      assert.equal(
        await cards.count(),
        jobs.filter(
          (j) =>
            f === "all" ||
            (f === "active"
              ? ["assigned", "in_progress"].includes(j.status)
              : j.status === f),
        ).length,
      );
    }
    await p.fill("#search", jobs[0].number);
    assert.equal(await cards.count(), 1);
    await cards.first().tap();
    await p.tap("summary");
    await p.tap("summary");
    await p.fill("#note-input", "Check <details>");
    await p.tap("#save-note");
    await p.tap('[aria-label="Like note 1"]');
    await p.tap('[aria-label="Reply to note 1"]');
    await p.fill("#note-input", "Follow up");
    await p.tap("#save-note");
    assert.equal(await p.locator(".note").count(), 2);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.tap("#back");
    await p.fill("#search", "");
    await cards.nth(1).tap();
    assert.equal(await p.locator(".note").count(), 0);
    await p.tap("#back");
    await cards.first().tap();
    assert.equal(await p.locator(".note").count(), 2);
    await p.reload();
    await cards.first().tap();
    assert.equal(await p.locator(".note").count(), 0);
    assert.deepEqual(errors, []);
    console.log(width, "PASS");
    await p.close();
  }
} finally {
  await browser.close();
}
