import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  Check,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  MessageCircle,
  Mic,
  RefreshCw,
  Search,
  X,
} from "lucide-react-native";
import type { RoomAPI } from "../../field-preview/room";
import type {
  Attachment,
  LocalMedia,
  ThreadConfig,
} from "../../field-preview/messaging";
import { cleanupMedia, MediaCard } from "./ChatMedia";
import { PrivateSheet, systemPickerPending } from "./ScreenSafety";

export type FileSnapshot = {
  folders: { id: string; name: string }[];
  files: {
    id: string;
    file: Attachment;
    created_at: string;
    folder_id: string | null;
    caption: string;
  }[];
  truncated: boolean;
};
type Props = {
  api: NonNullable<RoomAPI["files"]>;
  jobId: string;
  manager: boolean;
  messaging: ThreadConfig;
  onDenied: () => void;
};
type LinkedFile = FileSnapshot["files"][number];
const supported = new Set([
  "image/jpeg",
  "image/png",
  "application/pdf",
  "audio/mp4",
]);
function readableSize(bytes: number) {
  return bytes >= 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}
function readableDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
function Button({
  label,
  onPress,
  disabled = false,
  primary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.button, primary && s.primary, disabled && s.disabled]}
    >
      <Text style={[s.buttonText, primary && s.primaryText]}>{label}</Text>
    </Pressable>
  );
}
export default function JobFiles(props: Props) {
  return (
    <Panel
      key={`${props.jobId}:${props.messaging.api.businessId}:${props.messaging.api.uid}:${props.manager}`}
      {...props}
    />
  );
}
function Panel({ api, jobId, manager, messaging, onDenied }: Props) {
  const [data, setData] = useState<FileSnapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<string | null>("all");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [moving, setMoving] = useState<LinkedFile | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    id: string;
    file: LocalMedia;
  } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const alive = useRef(true);
  const accessLost = useRef(false);
  const lock = useRef(false);
  const requestVersion = useRef(0);
  const previewVersion = useRef(0);
  const copies = useRef(new Map<string, LocalMedia>());
  const latest = useRef({ api, messaging, onDenied });
  latest.current = { api, messaging, onDenied };

  // The component owns only copies downloaded here, never the shared chat cache.
  function clearCopies(update = true) {
    previewVersion.current++;
    for (const file of copies.current.values()) cleanupMedia(file);
    copies.current.clear();
    if (update && alive.current) {
      setPreview(null);
      setOpening(null);
    }
  }
  function fail(e: unknown) {
    const code = e instanceof Error ? e.message : "";
    if (code === "ACCESS") {
      accessLost.current = true;
      requestVersion.current++;
      clearCopies();
      setData(null);
      setQuery("");
      setName("");
      setCreating(false);
      setMoving(null);
      setDestination(null);
      setNotice("");
      setDenied(true);
      setError("Job files are no longer available to this account.");
      latest.current.onDenied();
    } else if (code === "UNAVAILABLE") {
      clearCopies();
      setData(null);
      setUnavailable(true);
      setError("Files are not available on this server yet.");
    } else {
      setError(
        code === "INVALID"
          ? "This file or folder could not be used. Refresh the list and try again."
          : "Could not complete that request. Check your connection and try again.",
      );
    }
  }
  async function request(
    action: "load" | "create" | "move",
    payload: Record<string, unknown> = {},
  ) {
    if (
      lock.current ||
      accessLost.current ||
      AppState.currentState !== "active"
    )
      return;
    lock.current = true;
    const version = ++requestVersion.current;
    clearCopies();
    setBusy(true);
    setError("");
    setNotice("");
    if (action === "load") setData(null);
    try {
      const result = await latest.current.api(jobId, action, payload);
      if (!alive.current || version !== requestVersion.current) return;
      const next =
        action === "load"
          ? result
          : await latest.current.api(jobId, "load", {});
      if (!alive.current || version !== requestVersion.current) return;
      if (next === true || !("files" in next)) throw Error("INVALID");
      setData(next);
      setUnavailable(false);
      if (action === "create") {
        setName("");
        setCreating(false);
        if (result !== true && "id" in result) setFolder(result.id);
        setNotice("Folder ready.");
      }
      if (action === "move") {
        setMoving(null);
        setNotice("File moved.");
      }
    } catch (e) {
      if (alive.current && version === requestVersion.current) fail(e);
    } finally {
      if (version === requestVersion.current || accessLost.current) {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    // A development StrictMode remount invalidates the first load; allow the
    // replacement load without letting its predecessor release this lock.
    lock.current = false;
    void request("load");
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" && !systemPickerPending()) {
        clearCopies();
        setMoving(null);
        setCreating(false);
        setName("");
      }
    });
    return () => {
      alive.current = false;
      requestVersion.current++;
      clearCopies(false);
      sub.remove();
    };
  }, [jobId]);

  async function openFile(item: LinkedFile) {
    if (busy || accessLost.current || AppState.currentState !== "active")
      return;
    clearCopies();
    const version = previewVersion.current;
    setError("");
    setOpening(item.id);
    try {
      const file = await latest.current.messaging.api.download(
        { kind: "job", id: jobId },
        item.file,
      );
      if (
        !alive.current ||
        version !== previewVersion.current ||
        accessLost.current ||
        AppState.currentState !== "active"
      ) {
        cleanupMedia(file);
        return;
      }
      copies.current.set(file.uri, file);
      setPreview({ id: item.id, file });
    } catch (e) {
      if (alive.current && version === previewVersion.current) fail(e);
    } finally {
      if (alive.current && version === previewVersion.current) setOpening(null);
    }
  }
  function chooseFolder(value: string | null) {
    clearCopies();
    setFolder(value);
  }
  const normalized = query.trim().toLocaleLowerCase();
  const filtered =
    data?.files.filter(
      (item) =>
        (folder === "all" || item.folder_id === folder) &&
        (!normalized ||
          `${item.file.name} ${item.caption}`
            .toLocaleLowerCase()
            .includes(normalized)),
    ) || [];
  const folders = [
    { id: "all", name: "All files" },
    { id: null, name: "Unfiled" },
    ...(data?.folders || []),
  ];
  const blocked = busy || denied || unavailable;
  const validName =
    !!name.trim() &&
    [...name.trim()].length <= 80 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(name);

  return (
    <View style={s.root}>
      <View style={s.heading}>
        <View style={s.grow}>
          <Text style={s.title}>Job files</Text>
          <Text style={s.subtitle}>Shared in this job’s chat</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh job files"
          accessibilityState={{ disabled: busy || denied }}
          disabled={busy || denied}
          onPress={() => void request("load")}
          style={[s.iconButton, (busy || denied) && s.disabled]}
        >
          {busy ? (
            <ActivityIndicator color="#3272d9" />
          ) : (
            <RefreshCw size={19} color="#49617c" />
          )}
        </Pressable>
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.notice}>
          {notice}
        </Text>
      )}
      {!denied && !unavailable && (
        <>
          <View style={s.search}>
            <Search size={18} color="#718197" />
            <TextInput
              accessibilityLabel="Search job files"
              placeholder="Search files and captions"
              placeholderTextColor="#718197"
              value={query}
              onChangeText={(value) => {
                clearCopies();
                setQuery(value);
              }}
              style={s.searchInput}
              autoCorrect={false}
              returnKeyType="search"
              editable={!busy}
            />
            {!!query && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear file search"
                style={s.clear}
                onPress={() => {
                  clearCopies();
                  setQuery("");
                }}
              >
                <X size={16} color="#64758b" />
              </Pressable>
            )}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.folderRow}
          >
            {folders.map((item) => (
              <Pressable
                key={item.id ?? "unfiled"}
                accessibilityRole="button"
                accessibilityLabel={item.name}
                accessibilityState={{
                  selected: folder === item.id,
                  disabled: blocked,
                }}
                disabled={blocked}
                onPress={() => chooseFolder(item.id)}
                style={[s.chip, folder === item.id && s.chipSelected]}
              >
                {item.id !== "all" && (
                  <Folder
                    size={14}
                    color={folder === item.id ? "#2264c5" : "#617289"}
                  />
                )}
                <Text
                  style={[s.chipText, folder === item.id && s.selectedText]}
                >
                  {item.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          {manager && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                creating ? "Close new folder" : "Create folder"
              }
              accessibilityState={{ disabled: blocked, expanded: creating }}
              disabled={blocked}
              style={s.newFolder}
              onPress={() => {
                clearCopies();
                setCreating(!creating);
              }}
            >
              <FolderPlus size={17} color="#2264c5" />
              <Text style={s.link}>
                {creating ? "Close new folder" : "New folder"}
              </Text>
            </Pressable>
          )}
          {manager && creating && (
            <View style={s.form}>
              <Text style={s.label}>Folder name</Text>
              <TextInput
                accessibilityLabel="Folder name"
                value={name}
                onChangeText={setName}
                maxLength={80}
                placeholder="e.g. Site photos"
                placeholderTextColor="#718197"
                style={s.input}
                editable={!blocked}
              />
              <Button
                label="Create folder"
                disabled={blocked || !validName}
                onPress={() => void request("create", { name: name.trim() })}
                primary
              />
            </View>
          )}
          {!!data && (
            <Text style={s.count}>
              {filtered.length} {filtered.length === 1 ? "file" : "files"}
              {data.truncated ? " · Latest 200 linked attachments" : ""}
            </Text>
          )}
          {!!data && filtered.length === 0 && (
            <View style={s.empty}>
              <Folder size={28} color="#8b9bb0" />
              <Text style={s.emptyTitle}>
                {normalized
                  ? "No matching files"
                  : folder !== "all"
                    ? "No files in this folder"
                    : "Keep job files together"}
              </Text>
              <Text style={s.emptyText}>
                {normalized
                  ? "Try another file name or caption."
                  : folder !== "all" && data.files.length
                    ? "Choose All files to find attachments shared in chat."
                    : "Add photos, PDFs or voice notes using + in this job’s chat. They’ll appear here."}
              </Text>
              {!normalized && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open this job’s chat"
                  style={s.chatLink}
                  onPress={() => {
                    clearCopies();
                    latest.current.messaging.navigate({
                      kind: "job",
                      id: jobId,
                    });
                  }}
                >
                  <MessageCircle size={17} color="#2264c5" />
                  <Text style={s.link}>Open job chat</Text>
                </Pressable>
              )}
            </View>
          )}
          {filtered.map((item) => {
            const Icon = item.file.mime.startsWith("image/")
              ? ImageIcon
              : item.file.mime.startsWith("audio/")
                ? Mic
                : FileText;
            const isOpen = preview?.id === item.id;
            const isOpening = opening === item.id;
            const folderName = data?.folders.find(
              (f) => f.id === item.folder_id,
            )?.name;
            const usable =
              supported.has(item.file.mime) &&
              item.file.bytes > 0 &&
              item.file.bytes <= 8388608;
            return (
              <View key={item.id} style={s.fileCard}>
                <View style={s.fileHeading}>
                  <View style={s.fileIcon}>
                    <Icon size={21} color="#3c6fae" />
                  </View>
                  <View style={s.grow}>
                    <Text style={s.fileName} numberOfLines={2}>
                      {item.file.name}
                    </Text>
                    <Text style={s.meta}>
                      {[
                        readableSize(item.file.bytes),
                        readableDate(item.created_at),
                        folderName,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                </View>
                {!!item.caption && (
                  <Text style={s.caption} numberOfLines={3}>
                    {item.caption}
                  </Text>
                )}
                <View style={s.actions}>
                  <Button
                    label={
                      isOpening
                        ? "Cancel opening"
                        : isOpen
                          ? "Close preview"
                          : usable
                            ? item.file.mime === "audio/mp4"
                              ? "Play voice note"
                              : "Preview file"
                            : "Preview unavailable"
                    }
                    disabled={blocked || !usable}
                    onPress={() =>
                      isOpen || isOpening ? clearCopies() : void openFile(item)
                    }
                  />
                  {manager && (
                    <Button
                      label="Move"
                      disabled={blocked}
                      onPress={() => {
                        clearCopies();
                        setMoving(item);
                        setDestination(item.folder_id);
                      }}
                    />
                  )}
                </View>
                {isOpening && (
                  <View style={s.loading}>
                    <ActivityIndicator color="#3272d9" />
                    <Text style={s.meta}>Opening private copy…</Text>
                  </View>
                )}
                {isOpen && preview && (
                  <View style={s.preview}>
                    <MediaCard file={preview.file} />
                  </View>
                )}
              </View>
            );
          })}
        </>
      )}
      <PrivateSheet
        visible={!!moving && manager && !denied}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setMoving(null);
        }}
      >
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <Text style={s.title}>Move file</Text>
            <Text style={s.subtitle} numberOfLines={2}>
              {moving?.file.name}
            </Text>
            <ScrollView
              style={s.choices}
              contentContainerStyle={s.choicesContent}
            >
              {folders
                .filter((item) => item.id !== "all")
                .map((item) => (
                  <Pressable
                    key={item.id ?? "unfiled"}
                    accessibilityRole="radio"
                    accessibilityLabel={item.name}
                    accessibilityState={{
                      checked: destination === item.id,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => setDestination(item.id)}
                    style={[
                      s.destination,
                      destination === item.id && s.chipSelected,
                    ]}
                  >
                    <Folder size={19} color="#49617c" />
                    <Text
                      style={[
                        s.destinationText,
                        destination === item.id && s.selectedText,
                      ]}
                    >
                      {item.name}
                    </Text>
                    {destination === item.id && (
                      <Check size={19} color="#2264c5" />
                    )}
                  </Pressable>
                ))}
            </ScrollView>
            {!!error && (
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            )}
            <View style={s.actions}>
              <Button
                label="Cancel"
                disabled={busy}
                onPress={() => setMoving(null)}
              />
              <Button
                label={busy ? "Moving…" : "Move file"}
                disabled={
                  blocked || !moving || destination === moving.folder_id
                }
                primary
                onPress={() => {
                  if (moving)
                    void request("move", {
                      id: moving.id,
                      folder_id: destination,
                    });
                }}
              />
            </View>
          </View>
        </View>
      </PrivateSheet>
    </View>
  );
}
const s = StyleSheet.create({
  root: { paddingHorizontal: 16, paddingVertical: 18, gap: 12 },
  heading: { flexDirection: "row", alignItems: "center", gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 19, fontWeight: "700", color: "#182b43" },
  subtitle: { fontSize: 13, lineHeight: 19, color: "#687b92", marginTop: 3 },
  iconButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 14,
    backgroundColor: "#edf2f8",
  },
  search: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    borderRadius: 13,
    paddingLeft: 13,
    paddingRight: 5,
    backgroundColor: "#edf2f8",
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: "#182b43",
    paddingVertical: 12,
  },
  clear: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  folderRow: { gap: 7, paddingVertical: 2 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 13,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: "#edf2f8",
  },
  chipSelected: { backgroundColor: "#e1edff" },
  chipText: { fontSize: 13, fontWeight: "600", color: "#5c6e85" },
  selectedText: { color: "#2264c5" },
  newFolder: {
    alignSelf: "flex-start",
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  link: { fontSize: 14, color: "#2264c5", fontWeight: "600" },
  count: { fontSize: 12, lineHeight: 18, color: "#687b92" },
  fileCard: {
    padding: 14,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e4eaf2",
    gap: 12,
  },
  fileHeading: { flexDirection: "row", alignItems: "center", gap: 11 },
  fileIcon: {
    width: 42,
    height: 46,
    borderRadius: 11,
    backgroundColor: "#edf3fb",
    alignItems: "center",
    justifyContent: "center",
  },
  fileName: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "600",
    color: "#1d3049",
  },
  meta: { fontSize: 12, lineHeight: 18, color: "#687b92", marginTop: 2 },
  caption: { fontSize: 13, lineHeight: 19, color: "#53677f" },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  button: {
    minHeight: 44,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 11,
    backgroundColor: "#edf2f8",
    justifyContent: "center",
    alignItems: "center",
  },
  buttonText: {
    fontSize: 13,
    lineHeight: 19,
    color: "#3e5b7c",
    fontWeight: "600",
  },
  primary: { backgroundColor: "#286bcc" },
  primaryText: { color: "#fff" },
  disabled: { opacity: 0.45 },
  loading: { flexDirection: "row", alignItems: "center", gap: 9 },
  preview: { overflow: "hidden", borderRadius: 12 },
  empty: {
    alignItems: "center",
    paddingVertical: 26,
    paddingHorizontal: 16,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#314862",
    textAlign: "center",
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 20,
    color: "#687b92",
    textAlign: "center",
  },
  chatLink: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  error: {
    fontSize: 13,
    lineHeight: 19,
    color: "#a33c39",
    backgroundColor: "#fff0ef",
    borderRadius: 10,
    padding: 12,
  },
  notice: { fontSize: 13, lineHeight: 19, color: "#287552" },
  form: { backgroundColor: "#fff", borderRadius: 14, padding: 14, gap: 10 },
  label: { fontSize: 13, fontWeight: "600", color: "#40566f" },
  input: {
    minHeight: 46,
    backgroundColor: "#edf2f8",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    color: "#182b43",
    fontSize: 14,
  },
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: 20,
    backgroundColor: "rgba(13,27,46,0.55)",
  },
  sheet: {
    backgroundColor: "#fff",
    padding: 20,
    borderRadius: 22,
    maxHeight: "85%",
    gap: 12,
  },
  choices: { flexGrow: 0 },
  choicesContent: { gap: 6 },
  destination: {
    minHeight: 48,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 10,
  },
  destinationText: { flex: 1, fontSize: 14, lineHeight: 20, color: "#40566f" },
});
