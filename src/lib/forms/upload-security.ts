const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const ZIP_MIMES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

export type FormUploadKind = "file" | "image";

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export function validateFormUpload(kind: FormUploadKind, mimeInput: string, bytes: Uint8Array): {
  mime: string; extension: string; image: boolean;
} {
  const mime = mimeInput.trim().toLowerCase();
  const extension = MIME_EXTENSIONS[mime];
  if (!extension || (kind === "image" && !IMAGE_MIMES.has(mime))) {
    throw new Error(kind === "image" ? "Please upload a PNG, JPG, WEBP, or GIF image" : "This file type is not allowed");
  }

  let valid = true;
  if (mime === "image/png") valid = startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  else if (mime === "image/jpeg") valid = startsWith(bytes, [0xff, 0xd8, 0xff]);
  else if (mime === "image/gif") valid = new TextDecoder().decode(bytes.slice(0, 6)) === "GIF87a" || new TextDecoder().decode(bytes.slice(0, 6)) === "GIF89a";
  else if (mime === "image/webp") valid = new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  else if (mime === "application/pdf") valid = new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  else if (ZIP_MIMES.has(mime)) valid = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  else if (mime === "application/msword" || mime === "application/vnd.ms-excel") {
    valid = startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  } else if (mime === "text/plain" || mime === "text/csv") {
    valid = !bytes.slice(0, 4096).includes(0);
  }
  if (!valid) throw new Error("The file content does not match its declared type");
  return { mime, extension, image: IMAGE_MIMES.has(mime) };
}

export function formUploadResponseHeaders(mime: string, extension: string): Record<string, string> {
  const image = IMAGE_MIMES.has(mime);
  return {
    "Content-Type": mime,
    "Content-Disposition": `${image ? "inline" : "attachment"}; filename="upload.${extension}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, max-age=300",
  };
}
