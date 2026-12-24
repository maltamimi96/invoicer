import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { FileText, Mic, Pause, Play, X } from "lucide-react-native";
import { PrivateSheet, withSystemPicker } from "./ScreenSafety";

import {
  nextPlaybackRate,
  playbackSeconds,
  seekFromTouch,
} from "./playbackRules";

import type { LocalMedia } from "../../field-preview/messaging";
export type { LocalMedia } from "../../field-preview/messaging";

import {
  maxAttachmentBytes as LIMIT,
  photoMetadata,
  isPhoto,
} from "../../field-preview/photo";
const owned = new Set<string>();
// Only reuse validation for the same object we wrote and read back. Picked
// input, uploads and shared content still undergo full byte validation.
const verifiedPhotos = new WeakSet<LocalMedia>();
function readyPhoto(file: LocalMedia) {
  return verifiedPhotos.has(file) && owned.has(file.uri);
}
// Only our app's randomised scratch copies, never a picker source or user file.
export function clearChatCache() {
  try {
    for (const entry of Paths.cache.list()) {
      if (
        entry instanceof File &&
        /^kirei-chat-[0-9]{13}-[a-z0-9]+[.](jpg|png|pdf|m4a)$/.test(entry.name)
      ) {
        try {
          entry.delete();
          owned.delete(entry.uri);
        } catch {
          /* retry on the next lock */
        }
      }
    }
  } catch {
    /* cache may not exist on first launch */
  }
}

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
  "audio/mp4": "m4a",
};
const isPickerCopy = (uri: string) =>
  local(uri) &&
  uri.startsWith(Paths.cache.uri) &&
  /\/(ImagePicker|DocumentPicker)\//.test(uri) &&
  !/(?:\.\.|%2e|%2f|%5c|\\)/i.test(uri);
const local = (uri: string) => /^file:\/\/\//.test(uri) && !/[?#]/.test(uri);
const errorText = (e: unknown) =>
  e instanceof Error
    ? e.message
    : "Could not use this attachment. Please try again.";
function validate(bytes: ArrayBuffer, meta: Omit<LocalMedia, "uri">) {
  if (
    !extensions[meta.mime] ||
    !Number.isInteger(meta.bytes) ||
    meta.bytes < 1 ||
    meta.bytes > LIMIT ||
    bytes.byteLength !== meta.bytes
  )
    throw Error("Choose a supported file up to 8 MiB.");
  if (
    !meta.name.trim() ||
    meta.name.length > 200 ||
    /[\x00-\x1f/\\]/.test(meta.name)
  )
    throw Error("The attachment name is invalid.");
  if (
    meta.duration !== undefined &&
    (!Number.isFinite(meta.duration) ||
      meta.duration <= 0 ||
      meta.duration > 120)
  )
    throw Error("Voice notes must be no longer than two minutes.");
  const b = new Uint8Array(bytes),
    ascii = (a: number, z: number) => String.fromCharCode(...b.slice(a, z));
  const matches =
    meta.mime === "image/jpeg"
      ? b[0] === 255 && b[1] === 216 && b[2] === 255
      : meta.mime === "image/png"
        ? [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)
        : meta.mime === "application/pdf"
          ? ascii(0, 5) === "%PDF-"
          : b.length >= 16 &&
            ascii(4, 8) === "ftyp" &&
            ["M4A ", "isom", "mp42", "mp41"].includes(ascii(8, 12));
  if (!matches)
    throw Error(
      "The file contents do not match its type. Choose JPEG, PNG, PDF or an M4A voice note.",
    );
}
export function cleanupMedia(file: LocalMedia): void {
  if (!owned.has(file.uri)) return;
  try {
    const native = new File(file.uri);
    if (native.exists) native.delete();
    owned.delete(file.uri);
  } catch {
    /* Keep ownership so cleanup can be retried. */
  }
}
export async function readMedia(file: LocalMedia): Promise<ArrayBuffer> {
  if (!local(file.uri)) throw Error("Only local attachments can be opened.");
  const native = new File(file.uri);
  if (
    !native.exists ||
    native.size !== file.bytes ||
    native.size > LIMIT ||
    native.size < 1
  )
    throw Error(
      "This attachment is missing or its size changed. Choose it again.",
    );
  const bytes = await native.arrayBuffer();
  validate(bytes, file);
  return bytes;
}
export async function saveMedia(
  bytes: ArrayBuffer,
  meta: Omit<LocalMedia, "uri">,
): Promise<LocalMedia> {
  validate(bytes, meta);
  const target = new File(
    Paths.cache,
    `kirei-chat-${Date.now()}-${Math.random().toString(36).slice(2)}.${extensions[meta.mime]}`,
  );
  const result = { ...meta, uri: target.uri };
  owned.add(result.uri);
  try {
    target.create({ overwrite: false });
    target.write(new Uint8Array(bytes));
    await readMedia(result);
    if (isPhoto(meta.mime)) verifiedPhotos.add(result);
    return result;
  } catch (e) {
    cleanupMedia(result);
    throw e;
  }
}
export function discardPickerCopies(result: {
  assets: { uri: string }[] | null;
}) {
  for (const asset of result.assets ?? []) {
    if (isPickerCopy(asset.uri)) {
      try {
        const file = new File(asset.uri);
        if (file.exists) file.delete();
      } catch {
        /* best effort */
      }
    }
  }
}
export async function importPhoto(asset: ImagePicker.ImagePickerAsset) {
  const { uri } = asset;
  if (!local(uri))
    throw Error("Download this photo to the phone and try again.");
  const file = new File(uri);
  try {
    if (!file.exists || file.size < 1)
      throw Error("This photo is unavailable. Choose it again.");
    if (file.size > LIMIT) throw Error("Choose a smaller photo, up to 8 MiB.");
    const bytes = await file.arrayBuffer();
    return await saveMedia(bytes, photoMetadata(bytes, asset.fileName));
  } finally {
    if (isPickerCopy(uri)) {
      try {
        if (file.exists) file.delete();
      } catch {
        /* cache cleanup only */
      }
    }
  }
}
async function importLocal(
  uri: string,
  name: string,
  mime: string,
  duration?: number,
) {
  if (!local(uri))
    throw Error(
      "The selected file is not available locally. Download it to this device first.",
    );
  const file = new File(uri);
  const meta = {
    name,
    mime,
    bytes: file.size,
    ...(duration !== undefined ? { duration } : {}),
  };
  // These directories contain copies produced by the native pickers, never the
  // user's library original. Other source locations are read without deletion.
  const pickerCopy = isPickerCopy(uri);
  if (pickerCopy) owned.add(uri);
  try {
    return await saveMedia(await readMedia({ uri, ...meta }), meta);
  } finally {
    if (pickerCopy) cleanupMedia({ uri, ...meta });
  }
}
const time = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function Action({
  label,
  onPress,
  disabled = false,
  primary = false,
}: {
  primary?: boolean;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        s.button,
        primary && { backgroundColor: "#1648be" },
        disabled && s.disabled,
      ]}
    >
      <Text style={[s.buttonText, primary && { color: "white" }]}>{label}</Text>
    </Pressable>
  );
}
const playing = new Set<object>();
const playbackStops = new Map<object, () => void>();
export const voicePlaying = () => playing.size > 0;
function AudioCard({ file }: { file: LocalMedia }) {
  const player = useAudioPlayer({ uri: file.uri }, { updateInterval: 200 }),
    status = useAudioPlayerStatus(player);
  const [error, setError] = useState(""),
    [rate, setRate] = useState(1),
    [working, setWorking] = useState(false);
  const live = useRef(true),
    version = useRef(0),
    locked = useRef(false),
    width = useRef(1);
  const duration = status.duration || file.duration || 0;
  const position = playbackSeconds(status.currentTime || 0, duration);
  useEffect(() => {
    if (status.playing) playing.add(player);
    else playing.delete(player);
    return () => {
      playing.delete(player);
    };
  }, [player, status.playing]);
  useEffect(() => {
    live.current = true;
    const pause = () => {
      version.current++;
      playing.delete(player);
      try {
        player.pause();
      } catch {
        /* Player may already have been released. */
      }
    };
    playbackStops.set(player, pause);
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") pause();
    });
    return () => {
      live.current = false;
      sub.remove();
      pause();
      playbackStops.delete(player);
    };
  }, [player]);
  async function toggle() {
    if (locked.current) return;
    setError("");
    if (player.playing) {
      playbackStops.get(player)?.();
      return;
    }
    locked.current = true;
    setWorking(true);
    const token = ++version.current;
    const valid = () =>
      live.current &&
      token === version.current &&
      AppState.currentState === "active";
    try {
      for (const [other, pause] of playbackStops) if (other !== player) pause();
      await setAudioModeAsync({
        allowsRecording: false,
        shouldPlayInBackground: false,
        playsInSilentMode: true,
      });
      if (!valid()) return;
      if (status.didJustFinish || (duration > 0 && position >= duration))
        await player.seekTo(0);
      if (!valid()) return;
      player.shouldCorrectPitch = true;
      player.setPlaybackRate(rate);
      playing.add(player);
      player.play();
    } catch (e) {
      playing.delete(player);
      if (live.current) setError(errorText(e));
    } finally {
      locked.current = false;
      if (live.current) setWorking(false);
    }
  }
  async function seek(seconds: number) {
    if (locked.current || duration <= 0) return;
    locked.current = true;
    try {
      await player.seekTo(playbackSeconds(seconds, duration));
      if (live.current) setError("");
    } catch (e) {
      if (live.current) setError(errorText(e));
    } finally {
      locked.current = false;
    }
  }
  return (
    <View style={s.audio}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          status.playing ? "Pause voice note" : "Play voice note"
        }
        accessibilityState={{ disabled: working }}
        disabled={working}
        style={({ pressed }) => [s.play, pressed && { opacity: 0.7 }]}
        onPress={() => void toggle()}
      >
        {working ? (
          <ActivityIndicator color="white" />
        ) : status.playing ? (
          <Pause color="white" size={21} />
        ) : (
          <Play color="white" size={21} />
        )}
      </Pressable>
      <View style={s.grow}>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Voice note playback"
          accessibilityValue={{
            min: 0,
            max: Math.max(1, Math.round(duration)),
            now: Math.round(position),
            text: `${time(position)} of ${time(duration)}`,
          }}
        >
          <Pressable
            accessibilityRole="adjustable"
            accessibilityLabel="Seek voice note"
            accessibilityHint="Tap to seek, or adjust by ten seconds"
            accessibilityValue={{
              min: 0,
              max: Math.max(1, Math.round(duration)),
              now: Math.round(position),
            }}
            accessibilityActions={[
              { name: "increment", label: "Forward ten seconds" },
              { name: "decrement", label: "Back ten seconds" },
            ]}
            onAccessibilityAction={(event) =>
              void seek(
                position +
                  (event.nativeEvent.actionName === "increment" ? 10 : -10),
              )
            }
            disabled={working || duration <= 0}
            onLayout={(event) => {
              width.current = event.nativeEvent.layout.width;
            }}
            onPress={(event) =>
              void seek(
                seekFromTouch(
                  event.nativeEvent.locationX,
                  width.current,
                  duration,
                ),
              )
            }
            style={s.seek}
          >
            <View pointerEvents="none" style={s.track}>
              <View
                style={[
                  s.progress,
                  {
                    width: `${duration > 0 ? (position / duration) * 100 : 0}%`,
                  },
                ]}
              />
            </View>
          </Pressable>
        </View>
        <Text
          style={[s.hint, { color: "#d6e2f5", fontVariant: ["tabular-nums"] }]}
        >
          {time(position)} / {time(duration)}
        </Text>
        {!!error && (
          <Text
            accessibilityRole="alert"
            style={[s.error, { color: "#ffd3c6" }]}
          >
            {error}
          </Text>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Voice note playback speed"
        accessibilityValue={{ text: `${rate} times` }}
        accessibilityHint="Cycles through 1, 1.5 and 2 times speed"
        disabled={working}
        style={({ pressed }) => [s.speed, pressed && { opacity: 0.7 }]}
        onPress={() => {
          try {
            const next = nextPlaybackRate(rate);
            player.shouldCorrectPitch = true;
            player.setPlaybackRate(next);
            setRate(next);
            setError("");
          } catch (e) {
            setError(errorText(e));
          }
        }}
      >
        <Text style={s.speedText}>{rate}×</Text>
      </Pressable>
    </View>
  );
}
export function MediaCard({
  file,
  compact = false,
}: {
  file: LocalMedia;
  compact?: boolean;
}) {
  const [ready, setReady] = useState(() => readyPhoto(file)),
    [error, setError] = useState(""),
    [zoom, setZoom] = useState(false);
  const [scale, setScale] = useState(1);
  const dimensions = useWindowDimensions();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const verified = readyPhoto(file);
    setReady(verified);
    setError("");
    let current = true;
    if (!verified)
      void readMedia(file)
        .then(() => {
          if (current) setReady(true);
        })
        .catch((e) => {
          if (current) setError(errorText(e));
        });
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") setZoom(false);
    });
    return () => {
      current = false;
      active.current = false;
      sub.remove();
    };
  }, [file.uri, file.bytes, file.mime]);
  async function share() {
    try {
      await readMedia(file);
      if (!(await Sharing.isAvailableAsync()))
        throw Error("File sharing is unavailable on this device.");
      if (active.current && AppState.currentState === "active")
        await withSystemPicker(() =>
          Sharing.shareAsync(file.uri, {
            mimeType: "application/pdf",
            UTI: "com.adobe.pdf",
            dialogTitle: "Open or share PDF",
          }),
        );
    } catch (e) {
      if (active.current) setError(errorText(e));
    }
  }
  if (error)
    return (
      <Text accessibilityRole="alert" style={s.error}>
        {error}
      </Text>
    );
  if (!ready)
    return (
      <ActivityIndicator
        accessibilityLabel="Checking attachment"
        color="#2459bd"
      />
    );
  if (file.mime === "audio/mp4") return <AudioCard file={file} />;
  if (file.mime === "application/pdf")
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open or share ${file.name}`}
        style={s.pdf}
        onPress={() =>
          Alert.alert(
            "Open or share PDF?",
            "This opens the device share sheet. A copy may remain in another app.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Continue", onPress: () => void share() },
            ],
          )
        }
      >
        <FileText size={24} color="#2459bd" />
        <View style={s.grow}>
          <Text style={s.title}>{file.name}</Text>
          <Text style={s.hint}>
            PDF · {(file.bytes / 1024).toFixed(0)} KB · Open or share
          </Text>
        </View>
      </Pressable>
    );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Enlarge ${file.name}`}
        onPress={() => setZoom(true)}
      >
        <Image
          source={{ uri: file.uri }}
          accessibilityLabel={file.name}
          style={[s.image, compact && { height: 196 }]}
          resizeMode="cover"
          onError={() =>
            setError("Image could not be displayed. Choose it again.")
          }
        />
      </Pressable>
      <PrivateSheet
        visible={zoom}
        transparent
        animationType="fade"
        onRequestClose={() => setZoom(false)}
      >
        <View style={s.zoom}>
          <Action label="Close image" onPress={() => setZoom(false)} />
          <Action
            label={scale === 1 ? "Zoom in" : "Zoom out"}
            onPress={() => setScale(scale === 1 ? 2 : 1)}
          />
          <ScrollView horizontal contentContainerStyle={s.zoomContent}>
            <ScrollView contentContainerStyle={s.zoomContent}>
              <Image
                source={{ uri: file.uri }}
                accessibilityLabel={file.name}
                style={{
                  width: (dimensions.width - 24) * scale,
                  height: dimensions.height * 0.7 * scale,
                }}
                resizeMode="contain"
              />
            </ScrollView>
          </ScrollView>
        </View>
      </PrivateSheet>
    </>
  );
}
export function MediaPicker({
  mode,
  onClose,
  onPick,
}: {
  mode: "voice" | "photo" | "camera" | "file";
  onClose: () => void;
  onPick: (file: LocalMedia, transcript: string) => void;
}) {
  const [file, setFile] = useState<LocalMedia | null>(null),
    [transcript, setTranscript] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [recording, setRecording] = useState(false);
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    numberOfChannels: 1,
    bitRate: 64000,
  });
  const state = useAudioRecorderState(recorder, 200);
  const alive = useRef(true),
    generation = useRef(0),
    current = useRef<LocalMedia | null>(null),
    running = useRef(false),
    lock = useRef(false),
    prepared = useRef(false),
    handingOff = useRef(false),
    closing = useRef(false),
    startTime = useRef(0);
  async function systemPicker<T extends { assets: { uri: string }[] | null }>(
    run: () => Promise<T>,
  ): Promise<T> {
    handingOff.current = true;
    try {
      return await withSystemPicker(run, discardPickerCopies);
    } finally {
      handingOff.current = false;
    }
  }
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const resetAudio = () =>
    setAudioModeAsync({
      allowsRecording: false,
      shouldPlayInBackground: false,
    }).catch(() => {});
  async function discardRecording() {
    try {
      if (prepared.current) {
        prepared.current = false;
        await recorder.stop();
      }
      const uri = recorder.uri;
      if (uri && local(uri)) {
        const raw = {
          uri,
          name: "Voice note.m4a",
          mime: "audio/mp4",
          bytes: 0,
        };
        owned.add(uri);
        cleanupMedia(raw);
      }
    } catch {
    } finally {
      await resetAudio();
    }
  }
  function cancel() {
    if (closing.current) return;
    closing.current = true;
    generation.current++;
    running.current = false;
    if (current.current) cleanupMedia(current.current);
    current.current = null;
    void discardRecording();
    onCloseRef.current();
  }
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener("change", (next) => {
      if (
        !handingOff.current &&
        (next === "background" || (next !== "active" && running.current))
      )
        cancel();
    });
    return () => {
      alive.current = false;
      generation.current++;
      sub.remove();
      if (current.current) cleanupMedia(current.current);
      void discardRecording();
    };
  }, []);
  async function accept(next: LocalMedia, token: number) {
    if (!alive.current || generation.current !== token) {
      cleanupMedia(next);
      return;
    }
    if (current.current) cleanupMedia(current.current);
    current.current = next;
    setFile(next);
  }
  async function stop() {
    if (lock.current || !running.current) return;
    lock.current = true;
    running.current = false;
    setBusy(true);
    setRecording(false);
    const token = generation.current;
    try {
      const duration = Math.min(
        120,
        Math.max(
          state.durationMillis / 1000,
          (Date.now() - startTime.current) / 1000,
        ),
      );
      prepared.current = false;
      await recorder.stop();
      await resetAudio();
      if (!recorder.uri)
        throw Error("No audio was captured. Try recording again.");
      const uri = recorder.uri;
      owned.add(uri);
      try {
        await accept(
          await importLocal(uri, "Voice note.m4a", "audio/mp4", duration),
          token,
        );
      } finally {
        cleanupMedia({
          uri,
          name: "Voice note.m4a",
          mime: "audio/mp4",
          bytes: 0,
        });
      }
    } catch (e) {
      try {
        prepared.current = recorder.getStatus().isRecording;
        await discardRecording();
      } catch {}
      if (alive.current && token === generation.current) setError(errorText(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (
      recording &&
      (state.durationMillis >= 120000 ||
        Date.now() - startTime.current >= 120000)
    )
      void stop();
  }, [recording, state.durationMillis]);
  useEffect(() => {
    if (!recording) return;
    const timer = setTimeout(
      () => void stop(),
      Math.max(0, 120000 - (Date.now() - startTime.current)),
    );
    return () => clearTimeout(timer);
  }, [recording]);
  async function start() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const token = ++generation.current;
    try {
      if (Platform.OS === "web")
        throw Error("Record voice notes in the native mobile app.");
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted)
        throw Error(
          "Microphone permission is required. Enable it in device settings and retry.",
        );
      if (
        !alive.current ||
        token !== generation.current ||
        AppState.currentState !== "active"
      )
        return;
      for (const pause of playbackStops.values()) pause();
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: false,
      });
      if (
        !alive.current ||
        token !== generation.current ||
        AppState.currentState !== "active"
      ) {
        await discardRecording();
        return;
      }
      await recorder.prepareToRecordAsync();
      prepared.current = true;
      if (
        !alive.current ||
        token !== generation.current ||
        AppState.currentState !== "active"
      ) {
        await discardRecording();
        return;
      }
      startTime.current = Date.now();
      recorder.record({ forDuration: 120 });
      running.current = true;
      setRecording(true);
    } catch (e) {
      await discardRecording();
      if (alive.current && token === generation.current) setError(errorText(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function pick() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const token = ++generation.current;
    try {
      if (mode === "file") {
        const result = await systemPicker(() =>
          DocumentPicker.getDocumentAsync({
            type: "application/pdf",
            multiple: false,
            copyToCacheDirectory: true,
          }),
        );
        if (!result.canceled) {
          const a = result.assets[0];
          await accept(
            await importLocal(a.uri, a.name, "application/pdf"),
            token,
          );
        }
      } else {
        if (mode === "camera") {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted)
            throw Error(
              "Camera permission is required. Enable it in device settings and retry.",
            );
        }
        if (!alive.current || token !== generation.current) return;
        const options: ImagePicker.ImagePickerOptions = {
          mediaTypes: ["images"],
          // Avoid copying the HEIC original from PHPicker. Request a compatible
          // representation and compressed photo, then inspect actual bytes.
          preferredAssetRepresentationMode:
            ImagePicker.UIImagePickerPreferredAssetRepresentationMode
              .Compatible,
          quality: 0.8,
          allowsEditing: false,
          base64: false,
        };
        const result =
          mode === "camera"
            ? await systemPicker(() => ImagePicker.launchCameraAsync(options))
            : await systemPicker(() =>
                ImagePicker.launchImageLibraryAsync(options),
              );
        if (!result.canceled) {
          await accept(await importPhoto(result.assets[0]), token);
        }
      }
    } catch (e) {
      if (alive.current && token === generation.current) setError(errorText(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function discard() {
    if (current.current) cleanupMedia(current.current);
    current.current = null;
    setFile(null);
    setTranscript("");
    setError("");
  }
  async function attach() {
    if (!file || lock.current) return;
    lock.current = true;
    setBusy(true);
    const token = generation.current;
    try {
      await readMedia(file);
      if (
        !alive.current ||
        token !== generation.current ||
        AppState.currentState !== "active"
      )
        return;
      current.current = null;
      onPick(file, transcript.trim());
    } catch (e) {
      if (alive.current) {
        current.current = file;
        setError(errorText(e));
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <PrivateSheet
      visible
      transparent
      animationType="slide"
      onRequestClose={cancel}
    >
      <View style={s.scrim}>
        <ScrollView
          style={s.sheet}
          contentContainerStyle={s.sheetContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.header}>
            <Text style={s.heading}>
              {mode === "voice"
                ? "Voice note"
                : mode === "file"
                  ? "Attach PDF"
                  : "Attach photo"}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel attachment"
              style={s.close}
              onPress={cancel}
            >
              <X size={22} color="#162339" />
            </Pressable>
          </View>
          <Text style={s.hint}>
            {mode === "voice"
              ? "Record up to two minutes. Review before attaching."
              : "Photos or PDF · Up to 8 MiB."}
          </Text>
          {!!error && (
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
          )}
          {file ? (
            <>
              <MediaCard file={file} />
              {mode === "voice" && (
                <>
                  <Text style={s.title}>Transcript (optional)</Text>
                  <TextInput
                    accessibilityLabel="Manual transcript"
                    placeholder="Type a transcript…"
                    placeholderTextColor="#536780"
                    value={transcript}
                    onChangeText={setTranscript}
                    maxLength={2000}
                    multiline
                    editable={!busy}
                    style={s.input}
                  />
                  <Text style={s.hint}>
                    Type the words you want to include.
                  </Text>
                </>
              )}
              <Action
                primary
                label="Use attachment"
                disabled={busy}
                onPress={() => void attach()}
              />
              <Action
                label="Discard and retry"
                disabled={busy}
                onPress={discard}
              />
            </>
          ) : mode === "voice" ? (
            <View style={s.record}>
              <Mic size={30} color={recording ? "#bb3019" : "#2459bd"} />
              <Text style={s.heading}>{time(state.durationMillis / 1000)}</Text>
              {recording && (
                <>
                  <Text accessibilityLiveRegion="polite" style={s.hint}>
                    Recording…
                  </Text>
                  <Text style={s.hint}>
                    {time(Math.max(0, 120 - state.durationMillis / 1000))}{" "}
                    remaining · Two minute limit
                  </Text>
                </>
              )}
              <Action
                label={recording ? "Stop and review" : "Start recording"}
                disabled={busy}
                onPress={() => void (recording ? stop() : start())}
              />
              {recording && (
                <Action label="Discard recording" onPress={cancel} />
              )}
            </View>
          ) : (
            <Action
              label={
                mode === "camera"
                  ? "Open camera"
                  : mode === "file"
                    ? "Choose PDF"
                    : "Choose photo"
              }
              disabled={busy}
              onPress={() => void pick()}
            />
          )}{" "}
          {busy && (
            <ActivityIndicator
              accessibilityLabel="Preparing attachment"
              color="#2459bd"
            />
          )}
        </ScrollView>
      </View>
    </PrivateSheet>
  );
}
const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  seek: { minHeight: 44, justifyContent: "center" },
  track: {
    height: 5,
    borderRadius: 3,
    backgroundColor: "#748ba8",
    overflow: "hidden",
  },
  progress: { height: 5, borderRadius: 3, backgroundColor: "#70b1ff" },
  speed: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: "#293d59",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
  },
  speedText: { fontSize: 12, fontWeight: "700", color: "#fff" },
  button: {
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: "#eaf1ff",
    padding: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: "#194ba3", fontSize: 14, fontWeight: "600" },
  disabled: { opacity: 0.45 },
  hint: { fontSize: 12, lineHeight: 18, color: "#536780" },
  error: { fontSize: 13, lineHeight: 19, color: "#a32915" },
  title: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: "#162339" },
  heading: { fontSize: 19, fontWeight: "700", color: "#162339" },
  audio: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    padding: 10,
    borderRadius: 18,
    backgroundColor: "#162339",
  },
  play: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#d83816",
    justifyContent: "center",
    alignItems: "center",
  },
  pdf: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#eef3fa",
  },
  image: { width: "100%", height: 180, borderRadius: 12 },
  zoom: {
    flex: 1,
    backgroundColor: "#162339",
    paddingTop: 50,
    paddingBottom: 24,
    paddingHorizontal: 12,
  },
  zoomContent: { flexGrow: 1, justifyContent: "center" },
  fullImage: { width: "100%", height: 500 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0c182b66" },
  sheet: {
    flexGrow: 0,
    maxHeight: "90%",
    backgroundColor: "white",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  sheetContent: { padding: 18, paddingBottom: 36, gap: 14 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  close: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    borderWidth: 1,
    borderColor: "#c4d3e6",
    borderRadius: 10,
    padding: 12,
    minHeight: 80,
    color: "#162339",
    fontSize: 16,
  },
  record: { alignItems: "center", gap: 15, paddingVertical: 20 },
});
