import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const PORT = 4179;
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(repoRoot, "test-harness", "service-worker");

const files = new Map([
  ["/", [join(fixtureRoot, "index.html"), "text/html; charset=utf-8"]],
  ["/synthetic-next", [join(fixtureRoot, "next.html"), "text/html; charset=utf-8"]],
  ["/harness.js", [join(fixtureRoot, "harness.js"), "application/javascript; charset=utf-8"]],
  ["/sw.js", [join(repoRoot, "public", "sw.js"), "application/javascript; charset=utf-8"]],
  ["/offline.html", [join(repoRoot, "public", "offline.html"), "text/html; charset=utf-8"]],
]);

const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", `http://${HOST}:${PORT}`).pathname;

  if (pathname === "/app-reachability") {
    response.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    });
    response.end("kirei-app-server-v1");
    return;
  }

  if (pathname === "/favicon.ico") {
    response.writeHead(204, { "Cache-Control": "no-store" });
    response.end();
    return;
  }

  const fixture = files.get(pathname);
  if (!fixture) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    response.end("Synthetic route not found");
    return;
  }

  const [path, contentType] = fixture;
  const headers = {
    "Content-Type": contentType,
    "Cache-Control": pathname === "/sw.js" || pathname === "/offline.html"
      ? "no-store, no-cache, must-revalidate"
      : "no-store",
  };
  if (pathname === "/sw.js") headers["Service-Worker-Allowed"] = "/";
  response.writeHead(200, headers);
  response.end(readFileSync(path));
});

server.listen(PORT, HOST, () => {
  console.log(`Kirei service-worker harness: http://${HOST}:${PORT}/`);
  console.log("Wait for ‘Worker ready’, stop this process, then follow ‘Open synthetic page’ to verify the real offline fallback.");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
