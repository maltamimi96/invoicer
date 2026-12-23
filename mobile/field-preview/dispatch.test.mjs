import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dispatchTransitions,
  dispatchSaveError,
  dispatchTransitionError,
  dispatchDate,
} from "../src/field-preview/dispatchRules.ts";
const crewId = "11111111-1111-4111-8111-111111111111";
const job = (status = "assigned") => ({
  status,
  updated_at: "2026-12-24T10:00:00Z",
  property_address: "24 Synthetic St",
  scheduled_date: "2026-12-25",
  crew: [{ id: crewId, name: "Synthetic worker", assigned: true }],
});
test("owner/admin transitions match the dispatch RPC, with no reopening closed jobs", () => {
  const expected = {
    draft: ["assigned", "cancelled"],
    assigned: ["draft", "in_progress", "cancelled"],
    in_progress: ["submitted", "cancelled"],
    submitted: ["in_progress", "reviewed", "cancelled"],
    reviewed: ["in_progress", "completed", "cancelled"],
    completed: [],
    cancelled: [],
  };
  for (const role of ["owner", "admin"])
    for (const [status, next] of Object.entries(expected))
      assert.deepEqual(dispatchTransitions(role, status), next);
  assert.equal(
    dispatchTransitionError(job("assigned"), "owner", "completed"),
    "This status change is not available.",
  );
});
test("workers can only start assigned work and submit work in progress", () => {
  for (const status of [
    "draft",
    "submitted",
    "reviewed",
    "completed",
    "cancelled",
  ])
    assert.deepEqual(dispatchTransitions("worker", status), []);
  assert.deepEqual(dispatchTransitions("worker", "assigned"), ["in_progress"]);
  assert.deepEqual(dispatchTransitions("worker", "in_progress"), ["submitted"]);
  assert.equal(
    dispatchTransitionError({ ...job(), crew: [] }, "worker", "in_progress"),
    null,
    "worker snapshots intentionally omit roster; server rechecks assignment",
  );
  assert.notEqual(dispatchTransitionError(job(), "worker", "draft"), null);
});
test("viewer/editor/unknown roles have no write actions", () => {
  for (const role of ["viewer", "editor", "unknown", ""]) {
    assert.deepEqual(dispatchTransitions(role, "assigned"), []);
    assert.notEqual(
      dispatchSaveError(job(), role, "24 Synthetic St", "2026-12-25", [crewId]),
      null,
    );
  }
});
test("draft allows partial planning, but assigning crew requires address and schedule", () => {
  const draft = job("draft");
  assert.equal(dispatchSaveError(draft, "owner", "", "", []), null);
  assert.notEqual(dispatchSaveError(draft, "owner", "", "", [crewId]), null);
  assert.notEqual(
    dispatchSaveError(draft, "owner", "24 Synthetic St", "", [crewId]),
    null,
  );
  assert.equal(
    dispatchSaveError(draft, "owner", "24 Synthetic St", "2026-12-25", [
      crewId,
    ]),
    null,
  );
});
test("active jobs cannot clear crew through save; must explicitly return to draft", () => {
  assert.notEqual(
    dispatchSaveError(job(), "owner", "24 Synthetic St", "2026-12-25", []),
    null,
  );
  assert.equal(dispatchTransitionError(job(), "owner", "draft"), null);
  assert.notEqual(
    dispatchTransitionError(job("in_progress"), "owner", "draft"),
    null,
  );
});
test("invalid dates, long addresses, unavailable and duplicate crew are rejected", () => {
  assert.equal(dispatchDate("2026-02-29"), false);
  assert.equal(dispatchDate("2028-02-29"), true);
  assert.equal(dispatchDate("2026-1-1"), false);
  assert.notEqual(
    dispatchSaveError(job(), "owner", "x".repeat(501), "2026-12-25", [crewId]),
    null,
  );
  assert.notEqual(
    dispatchSaveError(job(), "owner", "Valid", "2026-12-25", ["missing"]),
    null,
  );
  assert.notEqual(
    dispatchSaveError(job(), "owner", "Valid", "2026-12-25", [crewId, crewId]),
    null,
  );
  for (const status of ["completed", "cancelled"])
    assert.notEqual(
      dispatchSaveError(job(status), "owner", "Valid", "2026-12-25", [crewId]),
      null,
    );
});
test("manager start and assignment require the current dispatch prerequisites", () => {
  for (const update of [
    { property_address: null },
    { scheduled_date: null },
    { crew: [] },
  ])
    assert.notEqual(
      dispatchTransitionError({ ...job(), ...update }, "owner", "in_progress"),
      null,
    );
  assert.equal(
    dispatchTransitionError(job("reviewed"), "owner", "completed"),
    null,
  );
  assert.equal(
    dispatchTransitionError(job("submitted"), "admin", "reviewed"),
    null,
  );
});
