/**
 * Deterministic tests for the booking write-contention policy.
 *
 * WHY THIS FILE EXISTS, given booking-db.test.ts already exercises the same
 * helper against real Postgres:
 *
 * Because that one only catches a regression when the race happens to happen.
 * Measured: deleting the 57014 branch outright passed the DB suite 6 runs out
 * of 6; deleting the 40P01 retry survived 4 runs and only failed on the 5th.
 * A regression detector that fires one time in five is not a regression
 * detector. The DB test proves the behaviour is REAL against a real database;
 * this file proves the POLICY, deterministically, by feeding the helper the
 * SQLSTATEs by hand instead of hoping eight racers collide.
 *
 * The distinction the policy turns on:
 *   40P01 (deadlock)      — aborts instantly, so retrying is nearly free.
 *   57014 (lock timeout)  — already burned a full statement_timeout, so
 *                           retrying costs another one. Same meaning ("no
 *                           answer"), opposite correct response.
 */
import { describe, it, expect, vi } from "vitest";
import { withDeadlockRetry, writeAppointmentWithDeadlockRetry } from "./concurrency";

const pg = (code: string) => ({ data: null, error: { code, message: `synthetic ${code}` } });
const ok = { data: { id: "appt-1" }, error: null };

describe("booking write contention policy", () => {
  it("retries a deadlock and returns the success that follows it", async () => {
    const op = vi.fn()
      .mockResolvedValueOnce(pg("40P01"))
      .mockResolvedValueOnce(ok);
    const out = await writeAppointmentWithDeadlockRetry(op);
    expect(op).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ kind: "ok", data: { id: "appt-1" } });
  });

  it("gives up after the attempt budget and reports indeterminate, not success and not taken", async () => {
    const op = vi.fn().mockResolvedValue(pg("40P01"));
    const out = await writeAppointmentWithDeadlockRetry(op, 3);
    expect(op).toHaveBeenCalledTimes(3);
    expect(out).toEqual({ kind: "unavailable" });
  });

  it("does NOT retry a lock-wait timeout — each retry would cost another full statement_timeout", async () => {
    const op = vi.fn().mockResolvedValue(pg("57014"));
    const out = await writeAppointmentWithDeadlockRetry(op, 3);
    expect(op).toHaveBeenCalledTimes(1);          // the whole point
    expect(out).toEqual({ kind: "unavailable" }); // honest, not a generic error
  });

  it("never retries a genuine rejection, and calls it taken", async () => {
    const op = vi.fn().mockResolvedValue(pg("23P01"));
    const out = await writeAppointmentWithDeadlockRetry(op, 3);
    expect(op).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ kind: "taken" });
  });

  it("never reports a contention code as a raw error — that was the original bug", async () => {
    for (const code of ["40P01", "57014"]) {
      const out = await writeAppointmentWithDeadlockRetry(vi.fn().mockResolvedValue(pg(code)), 2);
      expect(out.kind).not.toBe("error");
    }
  });

  it("passes an unrelated Postgres error straight through for the caller to handle", async () => {
    const op = vi.fn().mockResolvedValue(pg("23505"));
    const out = await writeAppointmentWithDeadlockRetry(op, 3);
    expect(op).toHaveBeenCalledTimes(1);
    expect(out.kind).toBe("error");
  });

  it("low-level helper returns the last raw result when every attempt deadlocks", async () => {
    const op = vi.fn().mockResolvedValue(pg("40P01"));
    const raw = await withDeadlockRetry(op, 2);
    expect(op).toHaveBeenCalledTimes(2);
    expect(raw.error?.code).toBe("40P01");
  });
});
