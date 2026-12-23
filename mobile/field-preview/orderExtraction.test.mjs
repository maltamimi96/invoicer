import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(
  new URL("../src/field-preview/orderExtraction.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
});
const { extractOrder, matchProducts, lineIssues, orderText, emailDraft } =
  await import(
    "data:text/javascript;base64," + Buffer.from(outputText).toString("base64")
  );
const products = [
  { id: "s", name: "Roof sheets", unit: "each" },
  { id: "c", name: "Corners", unit: "each" },
];
test("splits informal multi item message without inventing quantities or specifications", () => {
  const lines = extractOrder("i want 3 sheets 4 corners", products);
  assert.equal(lines.length, 2);
  assert.deepEqual(
    lines.map((l) => l.quantity),
    ["3", "4"],
  );
  assert.deepEqual(
    lines.map((l) => l.productId),
    ["s", "c"],
  );
  assert.ok(lines.every((l) => !l.reviewed));
  assert.ok(lineIssues(lines[0]).some((i) => i.includes("dimensions")));
});
test("matches singular/plural and SKU; ambiguous matches remain unresolved", () => {
  assert.equal(matchProducts("sheet", products)[0].id, "s");
  assert.equal(
    extractOrder("3 sheets", [
      ...products,
      { id: "s2", name: "Wall sheets", unit: "each" },
    ])[0].productId,
    null,
  );
  assert.equal(
    matchProducts("ABC-1", [
      { id: "sku", name: "Special corner", unit: "each", sku: "ABC-1" },
    ])[0].id,
    "sku",
  );
});
test("unrecognised text remains available for manual review", () => {
  const line = extractOrder("some flashing please", products)[0];
  assert.equal(line.quantity, "");
  assert.equal(line.item, "some flashing please");
  assert.ok(lineIssues(line).length >= 3);
});
test("word quantities, units and commas preserved; dimensions not extra quantities", () => {
  const lines = extractOrder(
    "12 metres of Monument flashing, 30 roof sheets and three boxes of screws for Bankstown. Get them delivered tomorrow.",
    products,
  );
  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((l) => l.quantity),
    ["12", "30", "3"],
  );
  assert.equal(lines[0].unit, "metres");
  assert.equal(lines[2].unit, "boxes");
  assert.equal(extractOrder("3 sheets 2400 x 1200 mm", products).length, 1);
});
test("invalid quantities are flagged; output explicitly preliminary with open questions", () => {
  const l = extractOrder("0 sheets", products)[0];
  assert.ok(lineIssues(l).some((i) => i.includes("positive")));
  assert.match(orderText([l]), /PRELIMINARY/);
  assert.match(orderText([l]), /TO CONFIRM/);
  assert.match(orderText([l]), /Not approved, saved or placed/);
});
test("email draft percent encodes body and rejects recipient injection", () => {
  for (const value of [
    "a@b.com\r\nBcc:x@y.com",
    "a@b.com?bcc=x@y.com",
    "a@b.com,b@c.com",
    "not an email",
  ])
    assert.equal(emailDraft(value, "text"), null);
  const url = emailDraft("buyer@example.com", "hello &\n?bcc=no");
  assert.ok(url.startsWith("mailto:buyer%40example.com?"));
  assert.ok(url.includes("hello%20%26%0A%3Fbcc%3Dno"));
});

test("signed and incomplete decimal quantities cannot silently become positive integers", () => {
  for (const value of ["-3 sheets", ".5 sheets"])
    assert.ok(
      lineIssues(extractOrder(value, products)[0]).some((i) =>
        i.includes("positive"),
      ),
    );
});
