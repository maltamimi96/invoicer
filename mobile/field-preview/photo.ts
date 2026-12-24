// The library can retain the original HEIC name and MIME after iOS converts
// the selected copy. Only label the bytes that we will actually upload.
export const maxAttachmentBytes = 8 * 1024 * 1024;

export function photoMetadata(data: ArrayBuffer, original?: string | null) {
  const bytes = data.byteLength;
  if (!bytes || bytes > maxAttachmentBytes)
    throw Error("Choose a smaller photo, up to 8 MiB.");
  const header = new Uint8Array(data, 0, Math.min(bytes, 8));
  const starts = (values: number[]) => values.every((v, i) => header[i] === v);
  const extension = starts([255, 216, 255])
    ? "jpg"
    : starts([137, 80, 78, 71, 13, 10, 26, 10])
      ? "png"
      : null;
  if (!extension)
    throw Error(
      "This photo could not be converted. Choose a JPEG or PNG copy.",
    );
  const stem = (original || "")
    .replace(/\.[^.]*$/, "")
    .replace(/[\x00-\x1f/\\]/g, "")
    .trim()
    .slice(0, 180);
  return {
    bytes,
    mime: extension === "jpg" ? "image/jpeg" : "image/png",
    name: (stem || "Photo") + "." + extension,
  };
}

export function isPhoto(mime?: string) {
  return mime === "image/jpeg" || mime === "image/png";
}

// A photo may be larger than a voice-note preview. Prefer recent images,
// including the newest full-sized one, without fetching an entire album.
export function recentMedia<
  T extends { file?: { mime: string; bytes: number } | null },
>(rows: T[]) {
  let remaining = 12 * 1024 * 1024;
  const selected: T[] = [];
  const recent = rows.slice(-10).reverse();
  for (const photos of [true, false]) {
    for (const row of recent) {
      const file = row.file;
      if (!file || (photos ? !isPhoto(file.mime) : file.mime !== "audio/mp4"))
        continue;
      const limit = photos ? maxAttachmentBytes : 2 * 1024 * 1024;
      if (
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 1 ||
        file.bytes > limit ||
        file.bytes > remaining
      )
        continue;
      remaining -= file.bytes;
      selected.push(row);
      if (selected.length === 3) return selected;
    }
  }
  return selected;
}
