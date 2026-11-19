export const MAX_INBOUND_BODY_BYTES = 32 * 1024;

export class InboundBodyTooLargeError extends Error {}

/** Bound bytes before decoding/parsing; declared length is never the only check. */
export async function readBoundedInboundJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_INBOUND_BODY_BYTES) throw new InboundBodyTooLargeError();
  if (!request.body) throw new Error("Invalid JSON");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_INBOUND_BODY_BYTES) {
        try { await reader.cancel(); } catch { /* No partial input is parsed. */ }
        throw new InboundBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
