import { createContext, useContext, useEffect, useState } from "react";

export const PortraitContext = createContext<{
  versions: Map<string, string>;
  read: (id: string, version: string) => Promise<string>;
} | null>(null);

export function usePortrait(id?: string, fallback?: string) {
  const source = useContext(PortraitContext);
  const version = id && source?.versions.get(id);
  const [loaded, set] = useState<{
    read: NonNullable<typeof source>["read"];
    id: string;
    version: string;
    uri: string;
  }>();
  const read = source?.read;
  useEffect(() => {
    let alive = true;
    set(undefined);
    if (read && id && version)
      void read(id, version)
        .then((uri) => {
          if (alive) set({ read, id, version, uri });
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [read, id, version]);
  if (!version) return fallback;
  return loaded &&
    loaded.read === read &&
    loaded.id === id &&
    loaded.version === version
    ? loaded.uri
    : undefined;
}
