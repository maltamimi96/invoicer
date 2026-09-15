import { describe, expect, it } from "vitest";
import { formUploadResponseHeaders, validateFormUpload } from "./upload-security";

describe("public form upload security", () => {
  it("rejects executable web formats and MIME spoofing", () => {
    expect(() => validateFormUpload("file", "text/html", new TextEncoder().encode("<script>alert(1)</script>"))).toThrow(/not allowed/);
    expect(() => validateFormUpload("image", "image/png", new TextEncoder().encode("<svg onload=alert(1)>"))).toThrow(/does not match/);
  });

  it("accepts a valid PNG and serves it with nosniff", () => {
    const upload = validateFormUpload("image", "image/png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(upload).toEqual({ mime: "image/png", extension: "png", image: true });
    expect(formUploadResponseHeaders(upload.mime, upload.extension)).toMatchObject({
      "Content-Disposition": "inline; filename=\"upload.png\"",
      "X-Content-Type-Options": "nosniff",
    });
  });

  it("forces allowed non-images to download", () => {
    const upload = validateFormUpload("file", "application/pdf", new TextEncoder().encode("%PDF-1.7"));
    expect(formUploadResponseHeaders(upload.mime, upload.extension)["Content-Disposition"]).toBe("attachment; filename=\"upload.pdf\"");
  });
});
