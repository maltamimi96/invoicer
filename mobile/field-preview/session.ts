// The marker is not a credential. A biometric-protected token is never read
// unless this installation opted in and an unlock attempt is authorized.
export const tokenKey = "kirei.field.v2.refresh";
export const markerKey = "kirei.field.v2.enabled";
type Store = {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};
export function vault(store: Store) {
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
        await clear();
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
