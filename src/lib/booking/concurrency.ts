/**
 * Deadlock-safe retry wrapper for booking writes guarded by the
 * `appointments` GiST exclusion constraint.
 *
 * REPRODUCED against the local Supabase stack (see the "app-facing
 * contract" test in `__tests__/booking-db.test.ts`, and the raw-insert test
 * above it): 8 concurrent inserts at one slot produced exactly 1 winner —
 * but of the 7 losers, only a minority failed with 23P01 (exclusion
 * violation, i.e. "genuinely taken"). The rest failed with 40P01 (deadlock
 * detected), because Postgres's exclusion-constraint conflict check takes
 * row locks that concurrent inserters can acquire in different orders; its
 * deadlock detector then aborts whichever transaction it picks as the
 * victim — after making everyone else wait out its ~1s detection timeout.
 *
 * A deadlock victim was NOT told "you lost the race" — it was told
 * "Postgres picked you to die so the others could make progress", which
 * says nothing about whether ITS slot is actually taken. Mapping 40P01
 * straight to "that time was just taken" (409), the way 23P01 already is,
 * would sometimes tell a customer a free slot was taken when a retry would
 * very likely have produced a real answer (the row that made it in has
 * usually committed by the time a retry lands, so the retry either sees a
 * genuine 23P01 or, rarely, succeeds itself).
 *
 * FIX: retry the whole write on 40P01, a small bounded number of times, with
 * jittered backoff so retries don't re-collide in lockstep. If every attempt
 * still comes back 40P01, that is reported as a distinct, honest outcome
 * ("unavailable" — see `BookingWriteOutcome`) rather than lied into "taken"
 * (409) or folded into a generic 500: the request is genuinely indeterminate
 * at that point, not exhausted (like a real conflict) and not a platform
 * fault (like a real 500), so it gets its own retryable status and its own
 * message at the route layer.
 */

export interface RawWriteResult<T> {
  data: T | null;
  error: { code?: string; message?: string } | null;
}

/** The app-facing contract every booking write route must present:
 *  never a raw, unmapped Postgres error code — always one of these. */
export type BookingWriteOutcome<T> =
  | { kind: "ok"; data: T }
  /** 23P01 survived retries: the slot is genuinely, currently taken. */
  | { kind: "taken" }
  /** Contention (40P01 deadlock / 57014 lock-wait timeout) survived every
   *  retry: indeterminate — we never learned whether the slot was free. */
  | { kind: "unavailable" }
  /** Anything else (including 23505 idempotency races, which callers may
   *  want to handle specially before falling back to a generic 500). */
  | { kind: "error"; error: { code?: string; message?: string } };

/**
 * SQLSTATEs that mean "contention, not a verdict" — the write never got a
 * conclusive answer about whether the slot was free, so retrying is honest.
 *
 *  40P01 deadlock_detected — concurrent inserts took the exclusion
 *        constraint's conflict locks in different orders; the detector picked
 *        this one as the victim and aborted it.
 *  57014 query_canceled — this insert BLOCKED waiting on a conflicting row
 *        lock until the role's statement_timeout killed it. Measured on the
 *        local stack under 8-way contention; the public booking page runs as
 *        `anon`, whose timeout is 3s (`authenticated` is 8s), so this is the
 *        MORE likely outcome on the public path, not the exotic one.
 *
 * Neither says the slot is taken. 23P01 is the only code that says that, and
 * it is deliberately NOT in here — a genuine rejection must never be retried.
 *
 * The cost of retrying 57014 is that a slow-for-other-reasons query gets
 * re-issued up to maxAttempts times. Bounded and small, and far better than
 * handing a customer a generic error for a slot that may well be free.
 */
const RETRYABLE_CONTENTION = new Set(["40P01"]);

/**
 * Contention codes that are INDETERMINATE but must NOT be retried.
 *
 *  57014 query_canceled — the insert blocked on a conflicting row lock until
 *        statement_timeout killed it. Retrying costs another FULL timeout
 *        (3s as `anon`, 8s as `authenticated`) before it can fail the same
 *        way, so three attempts can leave a customer waiting ~9s and holding
 *        a connection the whole time. Measured: retrying 57014 pushed this
 *        path past 20s under 8-way contention.
 *
 * A deadlock aborts instantly, so retrying it is nearly free. A lock-wait
 * timeout is the opposite. Same "we never got an answer" meaning, opposite
 * correct response — so they are separated here rather than lumped together.
 */
const INDETERMINATE_NO_RETRY = new Set(["57014"]);

const DEFAULT_MAX_ATTEMPTS = 3; // 1 try + 2 retries
const BASE_DELAY_MS = 25;

function jitteredBackoff(attempt: number): number {
  // attempt is 1-based (the Nth retry so far). Linear-ish backoff with
  // jitter so simultaneous retriers don't re-collide in lockstep on the
  // same tick.
  return BASE_DELAY_MS * attempt + Math.random() * BASE_DELAY_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `op` and, if it fails with 40P01 (deadlock detected), retries up to
 * `maxAttempts` total attempts with jittered backoff. Any other outcome
 * (success, or a different error — including 23P01, genuinely taken) is
 * returned immediately, unretried. If every attempt deadlocks, the LAST raw
 * result is returned as-is (still `error.code === "40P01"`).
 *
 * This is the low-level primitive; booking routes should use
 * `writeAppointmentWithDeadlockRetry` below, which also maps the result to
 * the app-facing contract so no route re-derives that mapping itself.
 */
export async function withDeadlockRetry<T>(
  op: () => PromiseLike<RawWriteResult<T>>,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): Promise<RawWriteResult<T>> {
  let last: RawWriteResult<T> = { data: null, error: null };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    last = await op();
    if (!last.error || !RETRYABLE_CONTENTION.has(String(last.error.code))) return last;
    if (attempt < maxAttempts) await sleep(jitteredBackoff(attempt));
  }
  return last;
}

/**
 * The one entry point both booking routes (POST .../bookings and PATCH
 * .../bookings/{manage_token}) should call for the insert/update that is
 * guarded by the appointments exclusion constraint. Retries on 40P01 (see
 * module docs above) and normalises the result so a route never has to
 * branch on a raw SQLSTATE for this write itself.
 */
export async function writeAppointmentWithDeadlockRetry<T>(
  op: () => PromiseLike<RawWriteResult<T>>,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): Promise<BookingWriteOutcome<T>> {
  const result = await withDeadlockRetry(op, maxAttempts);
  if (!result.error) return { kind: "ok", data: result.data as T };
  if (result.error.code === "23P01") return { kind: "taken" };
  const code = String(result.error.code);
  if (RETRYABLE_CONTENTION.has(code) || INDETERMINATE_NO_RETRY.has(code)) {
    return { kind: "unavailable" };
  }
  return { kind: "error", error: result.error };
}
