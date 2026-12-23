import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  View,
  Image,
  Text,
  Pressable,
  Platform,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { Camera, UserRound } from "lucide-react-native";
import Svg, { Image as Raster } from "react-native-svg";
import * as Picker from "expo-image-picker";
import { thumbnail, type PortraitAPI } from "../../field-preview/portraits";
import { PortraitContext, usePortrait } from "./PortraitContext";
import {
  cleanupMedia,
  discardPickerCopies,
  importPhoto,
  type LocalMedia,
} from "./ChatMedia";
import { withSystemPicker } from "./ScreenSafety";

type Directory = {
  versions: Map<string, string>;
  ready: boolean;
  error: boolean;
};
const empty = () => ({
  versions: new Map<string, string>(),
  ready: false,
  error: false,
});
type Props = { api: PortraitAPI; children: React.ReactNode };
const DirectoryContext = React.createContext<{
  api: PortraitAPI;
  refresh: () => Promise<void>;
  state: Directory;
} | null>(null);

// A mounted business owns its memory cache. Only fetch images requested by
// visible rows. Revalidate the small version index on resume and each minute.
export function PortraitProvider({ api, children }: Props) {
  const [state, update] = useState<Directory>(empty);
  const generation = useRef(0);
  const cache = useRef(
    new Map<string, { version: string; result: Promise<string> }>(),
  ).current;
  const read = useCallback(
    (id: string, version: string) => {
      const entry = cache.get(id);
      if (entry?.version === version) return entry.result;
      const result = api.read(id, version).catch((err) => {
        if (cache.get(id)?.version === version) cache.delete(id);
        throw err;
      });
      cache.set(id, { version, result });
      return result;
    },
    [api, cache],
  );
  const refresh = useCallback(async () => {
    if (AppState.currentState !== "active") return;
    const token = ++generation.current;
    try {
      const versions = await api.index();
      if (generation.current !== token) return;
      for (const [id, value] of cache)
        if (versions.get(id) !== value.version) cache.delete(id);
      update({ versions, ready: true, error: false });
    } catch {
      if (generation.current === token) {
        cache.clear();
        update({ ...empty(), error: true });
      }
    }
  }, [api, cache]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (status) => {
      if (status === "active") void refresh();
      else {
        generation.current++;
        cache.clear();
        update(empty());
      }
    });
    void refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      generation.current++;
      sub.remove();
      clearInterval(timer);
      cache.clear();
    };
  }, [refresh, cache]);
  return (
    <DirectoryContext.Provider value={{ api, state, refresh }}>
      <PortraitContext.Provider value={{ versions: state.versions, read }}>
        {children}
      </PortraitContext.Provider>
    </DirectoryContext.Provider>
  );
}

export function ProfilePhoto() {
  const directory = React.useContext(DirectoryContext);
  return directory ? <Editor {...directory} /> : null;
}

function Editor({
  api,
  state,
  refresh,
}: NonNullable<React.ContextType<typeof DirectoryContext>>) {
  const current = usePortrait(api.uid);
  const [file, setFile] = useState<LocalMedia | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [remove, confirmRemoval] = useState(false);
  const [error, fail] = useState("");
  const alive = useRef(true),
    lock = useRef(false),
    svg = useRef<Svg>(null);
  const version = state.versions.get(api.uid);
  const pending = useRef<LocalMedia | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (pending.current) cleanupMedia(pending.current);
      pending.current = null;
    };
  }, []);
  function clear() {
    if (pending.current) cleanupMedia(pending.current);
    pending.current = null;
    setFile(null);
    setPreview("");
    confirmRemoval(false);
    fail("");
  }
  function broken() {
    clear();
    fail("Couldn’t prepare this photo. Try another image.");
  }
  useEffect(() => {
    if (!file || preview) return;
    const timeout = setTimeout(broken, 12000);
    return () => clearTimeout(timeout);
  }, [file, preview]);
  async function pick() {
    if (lock.current) return;
    clear();
    lock.current = true;
    setBusy(true);
    try {
      const selected = await withSystemPicker(
        () =>
          Picker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.75,
            preferredAssetRepresentationMode:
              Picker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          }),
        discardPickerCopies,
      );
      if (selected.canceled) return;
      const asset = selected.assets[0];
      if (!alive.current || asset.width * asset.height > 26000000) {
        discardPickerCopies(selected);
        throw Error("SIZE");
      }
      const local = await importPhoto(asset);
      if (!alive.current) {
        cleanupMedia(local);
        return;
      }
      pending.current = local;
      setFile(local);
    } catch {
      if (alive.current) fail("Choose a JPEG or PNG photo up to 8 MiB.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function renderPhoto(source: LocalMedia) {
    requestAnimationFrame(() => {
      if (!alive.current || pending.current !== source) return;
      // Draw a square bitmap from the local picker copy. Preview the resulting
      // PNG, never send the original bytes. Apple scales points by screen scale.
      const size = Platform.OS === "ios" ? 80 : 176;
      try {
        svg.current?.toDataURL(
          (raw) => {
            if (!alive.current || pending.current !== source) return;
            try {
              setPreview(thumbnail(raw));
            } catch {
              broken();
            }
          },
          { width: size, height: size },
        );
      } catch {
        broken();
      }
    });
  }
  async function save() {
    if (lock.current || (!remove && !preview) || !state.ready) return;
    lock.current = true;
    setBusy(true);
    fail("");
    try {
      await api.save(remove ? null : preview);
      if (alive.current) {
        clear();
        await refresh();
      }
    } catch {
      if (alive.current) fail("Couldn’t save your photo. Try again.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function button(label: string, run: () => void, destructive = false) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={run}
        style={({ pressed }) => [s.button, pressed && { opacity: 0.55 }]}
      >
        <Text style={[s.action, destructive && { color: "#bd260f" }]}>
          {label}
        </Text>
      </Pressable>
    );
  }
  const uri = preview ? "data:image/png;base64," + preview : current;
  return (
    <View style={s.section}>
      <View style={s.row}>
        <View style={s.frame}>
          {file && !preview ? (
            <Svg
              key={file.uri}
              ref={svg}
              width={76}
              height={76}
              viewBox="0 0 76 76"
            >
              <Raster
                href={{ uri: file.uri }}
                width={76}
                height={76}
                preserveAspectRatio="xMidYMid slice"
                onLoad={() => renderPhoto(file)}
              />
            </Svg>
          ) : uri ? (
            <Image
              accessibilityLabel={
                preview ? "Profile picture preview" : "My profile picture"
              }
              source={{ uri }}
              style={{ width: 76, height: 76 }}
              onError={preview ? broken : undefined}
            />
          ) : (
            <UserRound color="#075afb" size={32} />
          )}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.title}>My profile photo</Text>
          <Text style={s.help}>
            {remove
              ? "Remove your photo from this business?"
              : state.error
                ? "Profile photos are unavailable."
                : "Only members of this business can see this photo."}
          </Text>
        </View>
        {busy && <ActivityIndicator />}
      </View>
      {error !== "" && (
        <Text accessibilityRole="alert" style={s.help}>
          {error}
        </Text>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {state.error ? (
          button("Retry", () => void refresh())
        ) : !state.ready ? (
          <ActivityIndicator />
        ) : file || remove ? (
          <>
            {preview || remove ? (
              button(
                remove ? "Remove photo" : "Save photo",
                () => void save(),
                remove,
              )
            ) : (
              <ActivityIndicator />
            )}
            {button("Cancel", clear)}
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void pick()}
              style={({ pressed }) => [
                s.button,
                s.primary,
                pressed && { opacity: 0.7 },
              ]}
            >
              <Camera size={18} color="white" />
              <Text style={[s.action, { color: "white" }]}>
                {version ? "Change photo" : "Add photo"}
              </Text>
            </Pressable>
            {version && button("Remove", () => confirmRemoval(true), true)}
          </>
        )}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  section: {
    gap: 12,
    paddingVertical: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dfeb",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 14 },
  frame: {
    width: 76,
    height: 76,
    borderRadius: 38,
    overflow: "hidden",
    backgroundColor: "#e8f0ff",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 17, fontWeight: "700", color: "#141e34" },
  help: { fontSize: 14, lineHeight: 19, color: "#56657b" },
  button: {
    minHeight: 44,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    backgroundColor: "#eef3fc",
    borderRadius: 22,
  },
  primary: { backgroundColor: "#0458ef" },
  action: { color: "#0755d9", fontSize: 15, fontWeight: "600" },
});
