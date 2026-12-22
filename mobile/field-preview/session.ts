// The marker is not a credential. A biometric-protected token is never read
// unless the user taps unlock and this installation opted in.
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
