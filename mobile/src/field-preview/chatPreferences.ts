import { useEffect, useState, useRef } from "react";
import * as SecureStore from "expo-secure-store";

// Store theme and sound preferences plus starred message IDs. A star cannot recover content
// once a message leaves the user's authorized window.
type Prefs = { muted?: boolean; theme: string; stars: string[] };
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
let pending = Promise.resolve();
export function useChatPreferences(key: string) {
  const [prefs, set] = useState<Prefs>({ theme: "midnight", stars: [] });
  const [warning, warn] = useState("");
  const [ready, loaded] = useState(false);
  const current = useRef(prefs);
  const name = "kirei.field.chat.v1." + key;
  useEffect(() => {
    let live = true;
    pending
      .then(() => SecureStore.getItemAsync(name, options))
      .then((raw) => {
        if (!live || !raw) return;
        const data = JSON.parse(raw);
        if (
          typeof data?.theme === "string" &&
          Array.isArray(data.stars) &&
          data.stars.every((v: unknown) => typeof v === "string")
        ) {
          current.current = {
            theme: data.theme,
            muted: data.muted === true,
            stars: data.stars.slice(0, 40),
          };
          set(current.current);
        }
      })
      .catch(() => {
        if (live) warn("Couldn’t load chat preferences.");
      })
      .finally(() => {
        if (live) loaded(true);
      });
    return () => {
      live = false;
    };
  }, [name]);
  function save(patch: Partial<Prefs>) {
    if (!ready) return;
    const next = { ...current.current, ...patch };
    current.current = next;
    set(next);
    warn("");
    pending = pending
      .then(() => SecureStore.setItemAsync(name, JSON.stringify(next), options))
      .catch(() => warn("Changes apply for this session only."));
  }
  function toggleStar(id: string) {
    const ids = current.current.stars;
    if (!ids.includes(id) && ids.length >= 40) {
      warn("Remove a star before saving another message.");
      return;
    }
    save({
      stars: ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids],
    });
  }
  return { ...prefs, save, toggleStar, warning, ready };
}
