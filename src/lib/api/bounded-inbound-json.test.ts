import { describe, expect, it } from "vitest";
import { InboundBodyTooLargeError, MAX_INBOUND_BODY_BYTES, readBoundedInboundJson } from "./bounded-inbound-json";

function streamRequest(chunks: Uint8Array[], declared?: string, keepOpen = false) {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk); },
    // An overflow fixture stays open so cancellation reaches the underlying source.
    // Normal finite fixtures close when their queued chunks have been consumed.
    pull(controller) { if (!keepOpen) controller.close(); },
    cancel() { cancelled = true; },
  });
  const request = new Request("http://synthetic.invalid", {
    method: "POST", body, duplex: "half", headers: declared ? { "content-length": declared } : {},
  } as RequestInit & { duplex: "half" });
  return { request, cancelled: () => cancelled };
}
const bytes = (value: string) => new TextEncoder().encode(value);

describe("bounded inbound JSON reader", () => {
  it("accepts exactly the byte limit", async () => {
    const value = "x".repeat(MAX_INBOUND_BODY_BYTES - 8);
    const req = streamRequest([bytes(JSON.stringify({ x: value }))]);
    expect(await readBoundedInboundJson(req.request)).toEqual({ x: value });
    expect(req.request.body?.locked).toBe(false);
  });
  it.each([undefined, "1"])("enforces actual bytes without trusting length %s", async length => {
    const req = streamRequest([bytes(" ".repeat(MAX_INBOUND_BODY_BYTES)), bytes(" ")], length, true);
    await expect(readBoundedInboundJson(req.request)).rejects.toBeInstanceOf(InboundBodyTooLargeError);
    expect(req.cancelled()).toBe(true);
    expect(req.request.body?.locked).toBe(false);
  });
  it("rejects a declared oversized length before reading", async () => {
    const req = streamRequest([bytes("{}")], String(MAX_INBOUND_BODY_BYTES + 1));
    await expect(readBoundedInboundJson(req.request)).rejects.toBeInstanceOf(InboundBodyTooLargeError);
  });
  it("counts UTF-8 bytes, not JavaScript characters", async () => {
    const req = streamRequest([bytes(JSON.stringify({ x: "é".repeat(MAX_INBOUND_BODY_BYTES / 2) }))]);
    await expect(readBoundedInboundJson(req.request)).rejects.toBeInstanceOf(InboundBodyTooLargeError);
  });
  it("decodes a multibyte character split across chunks", async () => {
    const data = bytes('{"x":"é"}');
    const req = streamRequest([data.slice(0, 7), data.slice(7)]);
    expect(await readBoundedInboundJson(req.request)).toEqual({ x: "é" });
  });
  it.each([bytes("{bad"), new Uint8Array([123, 34, 120, 34, 58, 34, 255, 34, 125])])("rejects malformed JSON/UTF-8 %#", async data => {
    await expect(readBoundedInboundJson(streamRequest([data]).request)).rejects.toThrow();
  });
  it("rejects a missing body", async () => {
    await expect(readBoundedInboundJson(new Request("http://synthetic.invalid", { method: "POST" }))).rejects.toThrow("Invalid JSON");
  });
});
