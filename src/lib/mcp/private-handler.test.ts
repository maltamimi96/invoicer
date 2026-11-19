import { describe, expect, it } from "vitest";
import { privateMcpHandler } from "./private-handler";
describe("private MCP response wrapper", () => {
  it.each([200, 401, 403, 405])("preserves streaming body/status/headers and enforces no-store %s", async status => {
    const response = new Response("event: message\ndata: synthetic\n\n", { status, headers: { "Content-Type": "text/event-stream", "WWW-Authenticate": "Bearer", "Cache-Control": "public" } });
    const output = await privateMcpHandler(async () => response)(new Request("https://synthetic.invalid/api/mcp"));
    expect(output.status).toBe(status);
    expect(output.headers.get("Cache-Control")).toBe("private, no-store");
    expect(output.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(output.headers.get("Content-Type")).toBe("text/event-stream");
    expect(await output.text()).toBe("event: message\ndata: synthetic\n\n");
  });
  it("supports no-content SDK responses", async () => {
    const output = await privateMcpHandler(async () => new Response(null, { status: 204 }))(new Request("https://synthetic.invalid/api/mcp"));
    expect(output.status).toBe(204); expect(output.body).toBeNull();
  });
});
