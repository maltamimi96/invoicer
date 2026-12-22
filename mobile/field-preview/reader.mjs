import { project } from "./snapshot.mjs";

// The URL and MCP method are fixed. No user input controls the tool or destination.
const endpoint = "https://www.kireihq.com/api/mcp";
export async function readJobs(key, request = fetch) {
  if (!/^inv_[0-9a-f]{32}$/.test(key)) throw Error("Invalid key");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await request(endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
        "Cache-Control": "no-store",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_work_orders", arguments: { limit: 200 } },
      }),
    });
    if (
      !response.ok ||
      response.redirected ||
      (response.url && response.url !== endpoint)
    )
      throw Error("Connection failed");
    const text = await response.text();
    const messages = text.trimStart().startsWith("{")
      ? [JSON.parse(text)]
      : text
          .split(/\r?\n\r?\n/)
          .map((block) =>
            block
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5))
              .join("\n")
              .trim(),
          )
          .filter(Boolean)
          .map((line) => JSON.parse(line));
    const reply = messages.find((m) => m.id === 1 && m.jsonrpc === "2.0");
    if (!reply?.result || reply.error || reply.result.isError)
      throw Error("Work orders unavailable");
    const rows = JSON.parse(
      reply.result.content.find((v) => v.type === "text").text,
    );
    if (!Array.isArray(rows) || rows.length > 200)
      throw Error("Invalid work orders");
    const asOf = new Date().toISOString();
    return rows.length ? project({ asOf, jobs: rows }) : { asOf, jobs: [] };
  } finally {
    clearTimeout(timer);
  }
}
