import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const read = name => readFileSync(name, "utf8");
const versions = readdirSync("supabase/migrations")
  .filter(name => /^\d+_.*\.sql$/.test(name)).map(name => name.split("_")[0]);
assert.equal(new Set(versions).size, versions.length, "Duplicate database migration version");
assert.ok(read("scripts/field-chat-realtime.mjs").includes("import './require-hosted-db.mjs';"));
const { scripts } = JSON.parse(read("package.json"));
for (const name of ["db:local", "db:local:reset", "db:local:stop"]) {
  assert.equal(scripts[name], undefined, name + " should stay disabled");
}
for (const name of ["test-db-ci.mjs", "with-local-supabase.mjs"]) {
  assert.ok(read("scripts/" + name).startsWith('import "./require-hosted-db.mjs";'));
}
// Probe only the guard. Never start an actual service, including during regression tests.
for (const env of [{}, {CI:"true"}, {GITHUB_ACTIONS:"true", RUNNER_ENVIRONMENT:"self-hosted"},
                   {RUNNER_ENVIRONMENT:"github-hosted"}]) {
  const result = spawnSync(process.execPath, ["scripts/require-hosted-db.mjs"], { env, encoding:"utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GitHub-hosted Linux/);
}
const workflow = read(".github/workflows/ci.yml");
assert.ok(workflow.includes("branches: [main, 'codex/**']"));
assert.ok(workflow.includes("needs: [compile, browser, database]"));
assert.ok(workflow.includes("run: npm run test:db:ci"));
console.log("Database entry points and branch workflow passed.");

// The pilot branch runs Actions only. A missing or overlapping opt-in rule
// could create a Vercel preview with credentials intended for the live app.
const vercel = JSON.parse(read("vercel.json"));
assert.deepEqual(vercel.git?.deploymentEnabled, {
  "codex/mobile-field-pilot": false,
  "codex/mobile-pilot-build": false,
  "codex/field-testflight": false,
  "codex/field-messaging": false,
  "codex/chat-order-draft": false,
  "codex/field-operations": false,
  "codex/instant-chat": false,
  "codex/chat-return": false,
  "codex/chat-photo-testflight": false,
  "codex/chat-live-refresh": false,
  "codex/chat-realtime": false,
  "codex/chat-fast-entry": false,
  "codex/field-chat": false,
  "codex/field-quick-add": false,
  "codex/field-job-workspace": false,
  "codex/field-account-login": false,
});
console.log("Mobile pilot branch opts out of automatic Vercel deployments.");
