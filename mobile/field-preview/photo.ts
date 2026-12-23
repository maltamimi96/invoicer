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
