import { ESLint } from "eslint";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const extensions = /\.(?:[cm]?[jt]sx?)$/;
const git = (args, encoding = "utf8") => execFileSync("git", args, { encoding, stdio: ["ignore", "pipe", "ignore"] });
const nulPaths = (args) => git([...args, "-z"], "buffer").toString("utf8").split("\0").filter(Boolean);

function baseRevision() {
  if (process.env.GITHUB_BASE_SHA && !/^0+$/.test(process.env.GITHUB_BASE_SHA)) return process.env.GITHUB_BASE_SHA;
  if (existsSync("scripts/lint-baseline.sha")) return readFileSync("scripts/lint-baseline.sha", "utf8").trim();
  try { return git(["merge-base", "HEAD", "origin/main"]).trim(); } catch { return "HEAD"; }
}

const base = baseRevision();
const candidates = new Set([
  ...nulPaths(["diff", "--name-only", "--diff-filter=ACMR", `${base}...HEAD`]),
  ...nulPaths(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]),
  ...nulPaths(["diff", "--name-only", "--diff-filter=ACMR"]),
  ...nulPaths(["ls-files", "--others", "--exclude-standard"]),
]);
const eslint = new ESLint();
const files = [];
for (const file of candidates) {
  if (extensions.test(file) && existsSync(file) && !(await eslint.isPathIgnored(file))) files.push(file);
}

if (!files.length) {
  console.log("No changed JavaScript or TypeScript files to lint.");
  process.exit(0);
}

const key = (message) => `${message.severity}:${message.ruleId || "fatal"}`;
const counts = (messages) => messages.reduce((out, message) => out.set(key(message), (out.get(key(message)) || 0) + 1), new Map());
const regressions = [];
for (const file of files) {
  const [current] = await eslint.lintFiles([file]);
  let baselineMessages = [];
  try {
    const source = git(["show", `${base}:${file}`]);
    const [baseline] = await eslint.lintText(source, { filePath: file });
    baselineMessages = baseline.messages;
  } catch {
    baselineMessages = [];
  }
  const before = counts(baselineMessages);
  const after = counts(current.messages);
  for (const [diagnostic, amount] of after) {
    const added = amount - (before.get(diagnostic) || 0);
    if (added > 0) regressions.push({ file, diagnostic, messages: current.messages.filter((message) => key(message) === diagnostic).slice(-added) });
  }
}

if (regressions.length) {
  console.error("New lint diagnostics detected (run `npm run lint` to inspect the separate legacy backlog):");
  for (const item of regressions) for (const message of item.messages) {
    console.error(`${item.file}:${message.line}:${message.column} ${message.ruleId || "fatal"} ${message.message}`);
  }
  process.exit(1);
}
console.log(`No new lint diagnostics across ${files.length} changed source file(s).`);
