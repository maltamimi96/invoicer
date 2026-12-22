import fs from "node:fs";
import http from "node:http";
import { isIPv4 } from "node:net";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { project } from "./snapshot.mjs";
const require = createRequire(import.meta.url);
const [file, ip] = process.argv.slice(2);
if (
  !isIPv4(ip) ||
  !/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1$)/.test(ip)
)
  throw Error("Local IPv4 required");
const snapshot = project(JSON.parse(fs.readFileSync(file)));
const secret = randomBytes(32).toString("base64url");
const route = "/" + randomBytes(18).toString("hex");
const payload = require("crypto-js")
  .AES.encrypt(JSON.stringify(snapshot), secret)
  .toString();
const lib = fs.readFileSync(require.resolve("crypto-js/crypto-js.js"), "utf8");
const page = fs
  .readFileSync(new URL("index.html", import.meta.url), "utf8")
  .replace(
    "<script>",
    () => `<script>${lib}</script><script>
 let data
 try{data=JSON.parse(CryptoJS.AES.decrypt('${payload}',location.hash.slice(1)).toString(CryptoJS.enc.Utf8))}
 catch{document.body.textContent='Open the full private link from your Mac.';throw Error('Missing key')}`,
  )
  .replace("__JOBS__", "data.jobs")
  .replace("__AS_OF__", "data.asOf");
const server = http.createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  if (
    req.headers.host !== ip + ":4298" ||
    req.url !== route ||
    !["GET", "HEAD"].includes(req.method)
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(page);
});
server.listen(4298, ip, () =>
  console.log("http://" + ip + ":4298" + route + "#" + secret),
);
setTimeout(() => {
  server.close();
  server.closeAllConnections();
}, 4 * 3600000);
