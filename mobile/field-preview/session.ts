// The marker is not a credential. A biometric-protected token is never read
// unless this installation opted in and an unlock attempt is authorized.
export const tokenKey = "kirei.field.v2.refresh";
export const markerKey = "kirei.field.v2.enabled";
type Store = {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};
export function vault(
  store: Store,
  options: { removeBeforeWrite?: boolean } = {},
) {
  let pending: Promise<unknown> = Promise.resolve();
  function serial<T>(action: () => Promise<T>) {
    const next = pending.then(action, action);
    pending = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  async function clear() {
    try {
      await store.remove(markerKey);
    } finally {
      await store.remove(tokenKey);
    }
  }
  return {
    enabled: () => serial(async () => (await store.get(markerKey)) === "on"),
    clear: () => serial(clear),
    unlock: () =>
      serial(async () => {
        if ((await store.get(markerKey)) !== "on") return null;
        const token = await store.get(tokenKey);
        if (!token) await clear();
        return token;
      }),
    save: (token: string, valid: () => boolean) =>
      serial(async () => {
        if (!valid() || !token) return false;
        // iOS authenticates updates to an existing protected item a second time.
        // Recreating it preserves the single prompt used by the existing vault.
        // Other platforms retain the old token if an atomic replacement fails.
        if (options.removeBeforeWrite) await clear();
        if (!valid()) return false;
        await store.put(tokenKey, token);
        if (!valid()) {
          await clear();
          return false;
        }
        await store.put(markerKey, "on");
        if (!valid()) {
          await clear();
          return false;
        }
        return true;
      }),
  };
}
export function generation() {
  let id = 0;
  return {
    invalidate: () => {
      id++;
    },
    begin: () => {
      const ticket = ++id;
      return () => id === ticket;
    },
  };
}

// No workspace is allowed while waiting for the authenticator app.
export function verificationWindow(now = Date.now) {
  let until = 0;
  return {
    start() {
      until = now() + 180000;
    },
    pending: () => until > 0,
    active: () => until > now(),
    end() {
      until = 0;
    },
  };
}

// One attempt per real foreground entry. Inactive biometric prompts, picker
// handoffs and MFA transitions must not arm another attempt.
export function automaticUnlock() {
  let armed = true;
  return {
    pending: () => armed,
    background({
      authorized,
      remembered,
      authenticating,
      refreshingBiometric = false,
      handoff,
      verifying,
    }: {
      authorized: boolean;
      remembered: boolean;
      authenticating: boolean;
      refreshingBiometric?: boolean;
      handoff: boolean;
      verifying: boolean;
    }) {
      if (
        (!authenticating || refreshingBiometric) &&
        !handoff &&
        !verifying &&
        (authorized || remembered)
      )
        armed = true;
    },
    cancel() {
      armed = false;
    },
    take({
      enabled,
      available,
      active,
      blocked,
    }: {
      enabled: boolean;
      available: boolean;
      active: boolean;
      blocked: boolean;
    }) {
      if (!armed || !active || blocked) return false;
      armed = false;
      return enabled && available;
    },
  };
}
export function businessMemory(store: Store) {
  let pending: Promise<unknown> = Promise.resolve();
  function serial<T>(fn: () => Promise<T>) {
    const next = pending.then(fn, fn);
    pending = next.catch(() => undefined);
    return next;
  }
  function key(uid: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(uid)) throw Error("Invalid user");
    return "kirei.field.v2.business." + uid;
  }
  return {
    restore: (uid: string, authorized: readonly { id: string }[]) =>
      serial(async () => {
        const saved = await store.get(key(uid));
        if (saved && authorized.some((b) => b.id === saved)) return saved;
        if (saved) await store.remove(key(uid));
        return authorized.length === 1 ? authorized[0].id : null;
      }),
    save: (uid: string, id: string, valid: () => boolean) =>
      serial(async () => {
        if (!valid() || !id) return;
        await store.put(key(uid), id);
        if (!valid()) await store.remove(key(uid));
      }),
  };
}

// Retry only transport/service failures, never denied credentials, MFA or access.
export function transientSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as {
    name?: string;
    message?: string;
    status?: number;
    code?: string;
  };
  return (
    e.name === "AuthRetryableFetchError" ||
    (typeof e.status === "number" && (e.status === 429 || e.status >= 500)) ||
    ["PGRST000", "PGRST001", "PGRST002"].includes(e.code || "") ||
    /network request failed|failed to fetch|networkerror|load failed|fetch failed/i.test(
      e.message || "",
    )
  );
}
export async function retrySession<T>(
  run: () => Promise<T>,
  valid: () => boolean,
  wait: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, 400)),
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!valid() || !transientSessionError(error)) throw error;
    await wait();
    if (!valid()) throw error;
    return run();
  }
}

// Device-unlocked, device-only storage: routine resume never invokes biometrics.
export const sessionKey = "kirei.field.v3.refresh";
export function sessionVault(store: Store) {
  const legacy = vault(store);
  let pending: Promise<unknown> = Promise.resolve();
  let migrationAttempted = false;
  function serial<T>(run: () => Promise<T>) {
    const next = pending.then(run, run);
    pending = next.catch(() => undefined);
    return next;
  }
  async function clear() {
    const results = await Promise.allSettled([
      store.remove(sessionKey),
      legacy.clear(),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  return {
    enabled: () =>
      serial(
        async () =>
          !!(await store.get(sessionKey)) ||
          (!migrationAttempted && (await legacy.enabled())),
      ),
    unlock: () =>
      serial(async () => {
        const current = await store.get(sessionKey);
        if (current) return current;
        if (migrationAttempted || !(await legacy.enabled())) return null;
        migrationAttempted = true;
        // No new secret is written until the caller successfully refreshes auth.
        return legacy.unlock();
      }),
    save: (token: string, valid: () => boolean) =>
      serial(async () => {
        if (!token || !valid()) return false;
        await store.put(sessionKey, token);
        if (!valid()) {
          await clear();
          return false;
        }
        await legacy.clear();
        if (!valid()) {
          await clear();
          return false;
        }
        return true;
      }),
    clear: () => serial(clear),
  };
}
