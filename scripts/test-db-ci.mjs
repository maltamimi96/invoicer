import "./require-hosted-db.mjs";
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
for (const file of [".env", ".env.test", ".env.local", ".env.test.local"]) {
  if (existsSync(path.join(root, file))) throw new Error("Use a clean worktree without local environment files.");
}
const supabaseBin = path.join(root, "node_modules", ".bin", "supabase");
const vitestBin = path.join(root, "node_modules", ".bin", "vitest");
const requestedBase = Number(process.env.AGENCY_DB_PORT || 55_400 + (process.pid % 100) * 20);
if (!Number.isInteger(requestedBase) || requestedBase < 10_000 || requestedBase > 64_000) {
  throw new Error("AGENCY_DB_PORT must be an integer between 10000 and 64000.");
}

const ports = [requestedBase - 1, requestedBase, requestedBase + 1, requestedBase + 2, requestedBase + 3, requestedBase + 6, requestedBase + 8, requestedBase + 10];
const projectId = `kirei-ci-${process.pid}-${Date.now()}`;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "kirei-db-ci-"));

function command(bin, args, options = {}) {
  const result = spawnSync(bin, args, { cwd: root, encoding: "utf8", stdio: options.capture ? "pipe" : "inherit", env: options.env || process.env, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(bin)} ${args.join(" ")} failed with status ${result.status}${options.capture ? `\n${result.stderr}` : ""}`);
  return result.stdout || "";
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

function parseEnv(raw) {
  return Object.fromEntries(raw.split(/\r?\n/).map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((match) => {
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) value = JSON.parse(value);
    return [match[1], value];
  }));
}

let attemptedStart = false;
try {
  command(process.execPath, ["--test", "scripts/field-push-worker.test.mjs", "scripts/field-push-edge.test.mjs"]);
  command(supabaseBin, ["--version"]);
  const checks = await Promise.all(ports.map(portIsFree));
  const busy = ports.filter((_, index) => !checks[index]);
  if (busy.length) throw new Error(`Refusing to touch occupied local ports: ${busy.join(", ")}`);

  cpSync(path.join(root, "supabase"), path.join(tempRoot, "supabase"), {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(path.join(root, "supabase"), source);
      const segments = relative.split(path.sep);
      return !segments.includes(".temp") && !segments.some((segment) => segment.startsWith(".env"));
    },
  });
  if (existsSync(path.join(tempRoot, "supabase", ".temp"))) throw new Error("Refusing copied Supabase link metadata.");
  const configPath = path.join(tempRoot, "supabase", "config.toml");
  let config = readFileSync(configPath, "utf8");
  config = config.replace(/project_id = "[^"]+"/, `project_id = "${projectId}"`)
    .replace("port = 54321", `port = ${requestedBase}`)
    .replace("port = 54322", `port = ${requestedBase + 1}`)
    .replace("shadow_port = 54320", `shadow_port = ${requestedBase - 1}`)
    .replace("port = 54329", `port = ${requestedBase + 8}`)
    .replace("port = 54323", `port = ${requestedBase + 2}`)
    .replace("port = 54324", `port = ${requestedBase + 3}`)
    .replace("port = 54327", `port = ${requestedBase + 6}`)
    .replace("inspector_port = 8083", `inspector_port = ${requestedBase + 10}`);
  writeFileSync(configPath, config);
  const written = readFileSync(configPath, "utf8");
  if (!written.includes(`project_id = "${projectId}"`) || written.includes('project_id = "kirei-local"')) throw new Error("Unique disposable project ID was not applied.");
  for (const port of ports) if (!written.includes(String(port))) throw new Error(`Disposable config is missing reserved port ${port}.`);

  attemptedStart = true;
  command(supabaseBin, ["start", "--workdir", tempRoot]);
  const local = parseEnv(command(supabaseBin, ["status", "-o", "env", "--workdir", tempRoot], { capture: true }));
  const apiUrl = new URL(local.API_URL);
  if (apiUrl.protocol !== "http:" || !["127.0.0.1", "localhost", "::1"].includes(apiUrl.hostname) || Number(apiUrl.port) !== requestedBase) {
    throw new Error(`Refusing non-isolated Supabase target: ${apiUrl.href}`);
  }
  for (const key of ["ANON_KEY", "SERVICE_ROLE_KEY"]) if (!local[key]) throw new Error(`Local Supabase did not report ${key}.`);
  // Rehearse the standalone messaging install and realtime upgrade in the
  // disposable runner. The full reset and complete suite below still run.
  const tests = path.join(tempRoot, "supabase", "tests");
  const allTests = path.join(tempRoot, "all-tests");
  const marker = "-- CI: install standalone messaging here after seeding the earlier schema.";
  const suite = readFileSync(path.join(tests, "field_messaging.sql"), "utf8");
  if (suite.split(marker).length !== 2) throw new Error("Missing standalone field messaging fixture boundary.");
  const migrations = [
    "20261218120000_staff_conversations.sql",
    "20261219000000_field_messaging.sql",
    "20261219010000_field_push.sql",
  ].map(file => readFileSync(path.join(tempRoot, "supabase", "migrations", file), "utf8")).join("\n");
  // Exercise a data-only recovery of related rows, then install messaging
  // on the restored records. Only this runner's synthetic fixtures enter the archive.
  const resetBaseline = () => command(supabaseBin, [
    "db", "reset", "--local", "--version", "20260813100000", "--no-seed", "--workdir", tempRoot,
  ]);
  const container = "supabase_db_" + projectId;
  const verifyContainer = () => {
    const addresses = command("docker", ["port", container, "5432/tcp"], { capture: true });
    if (!addresses.trim().split(/\s+/).some(addr => addr.endsWith(":" + (requestedBase + 1)))) {
      throw new Error("Disposable database port does not match the current project.");
    }
  };
  const postgres = (tool, args, input) => {
    const result = spawnSync("docker", [
      "exec", "-i", "--user", "postgres", container, tool,
      "--host=/var/run/postgresql", "--username=postgres", "--dbname=postgres", "--no-password", ...args,
    ], { input, maxBuffer: 8 * 1024 * 1024 });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Synthetic recovery ${tool} failed: ${result.stderr}`);
    return result.stdout;
  };
  const sql = text => postgres("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-1"], text).toString().trim();
  const tables = ["work_orders", "work_order_updates", "job_materials", "tasks"];
  const snapshot = "SELECT jsonb_build_object(" + tables.map(table =>
    `'${table}', (SELECT jsonb_agg(t ORDER BY t.id) FROM public.${table} t)`
  ).join(", ") + ") AS records";
  const start = suite.indexOf("INSERT INTO auth.users");
  const children = suite.indexOf("INSERT INTO public.work_orders");
  const boundary = suite.indexOf(marker);
  if (!(start > 0 && start < children && children < boundary)) throw new Error("Missing fixture boundaries.");
  resetBaseline();
  verifyContainer();
  sql(suite.slice(start, boundary));
  const before = sql(snapshot);
  const rows = JSON.parse(before);
  if (tables.some(t => !rows[t]?.length)) throw new Error("Missing synthetic source rows.");
  const archive = postgres("pg_dump", [
    "--format=custom", "--data-only", ...tables.map(t => "--table=public." + t),
  ]);
  resetBaseline();
  verifyContainer();
  sql(suite.slice(start, children)); // Recreate only the users, businesses and staff.
  if (Object.values(JSON.parse(sql(snapshot))).some(v => v !== null)) throw new Error("Restore target is not empty.");
  postgres("pg_restore", ["--single-transaction", "--exit-on-error", "--no-owner", "--no-privileges"], archive);
  if (sql(snapshot) !== before) throw new Error("Restored job records differ from the exported fixtures.");
  console.log("Synthetic restore passed for all jobs, updates, materials and tasks.");

  const install = `\\set standalone_messaging true
    CREATE TEMP TABLE before_install AS ${snapshot};
    ${migrations}
    SELECT is((${snapshot}), (SELECT records FROM before_install), 'install preserves existing job, task and update rows');`;
  renameSync(tests, allTests);
  mkdirSync(tests);
  const rehearsal = path.join(tests, "field_messaging_standalone.sql");
  // Upgrade a populated messenger without installing unrelated feature migrations.
  const upgradeFiles = ["20261223150000_field_chat_status.sql", "20261224130000_field_chat_signals.sql"];
  const upgrade = upgradeFiles.map(file => readFileSync(path.join(tempRoot, "supabase", "migrations", file), "utf8")).join("\n");
  const existing = [...tables, "staff_conversation_messages", "field_message_metadata", "field_message_alerts"];
  const history = "SELECT jsonb_build_object(" + existing.map(t =>
    `'${t}', (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)) FROM public.${t} r)`
  ).join(", ") + ") AS records";
  const finish = "SELECT * FROM finish();";
  if (suite.split(finish).length !== 2) throw new Error("Missing field upgrade boundary.");
  const withUpgrade = suite.slice(boundary + marker.length).replace(finish, () => `
    CREATE TEMP TABLE before_realtime AS ${history};
    ${upgrade}
    SELECT is((${history}), (SELECT records FROM before_realtime), 'upgrade preserves populated jobs, chats and alerts');
    SELECT is((SELECT count(*) FROM public.field_chat_signals), 0::bigint, 'upgrade emits no historical notifications');
    SELECT is((SELECT count(*) FROM public.field_message_receipts), 0::bigint, 'upgrade invents no historical receipts');
    ${finish}`);
  writeFileSync(rehearsal, suite.slice(0, start) + install + withUpgrade);
  command(supabaseBin, ["test", "db", "--workdir", tempRoot]);
  renameSync(tests, path.join(tempRoot, "standalone-tests"));
  renameSync(allTests, tests);
  // Exercise the production wake query without registering any cron job or contacting a provider.
  const wakeQuery = readFileSync("scripts/field-push-wake.sql", "utf8")
    .replaceAll("__PROJECT_REF__", "a".repeat(20))
    .replace("net.http_post(", "pg_temp.capture(")
    .replace("public.field_push_outbox", "pg_temp.mock_queue")
    .replace("vault.decrypted_secrets", "pg_temp.mock_keyring");
  if (/net\.http|vault\.|public\.field_push_outbox/i.test(wakeQuery)) throw new Error("Unmocked wake dependency.");
  const wakeTest = readFileSync("scripts/field-push-wake.test.sql", "utf8")
    .replace("-- CI: inject field notification scheduler here", () => wakeQuery);
  writeFileSync(path.join(tests, "field_push_wake.sql"), wakeTest);


  command(supabaseBin, ["db", "reset", "--local", "--workdir", tempRoot]);
  command(supabaseBin, ["test", "db", "--workdir", tempRoot]);

  const env = {
    ...process.env,
    SUPABASE_URL: local.API_URL,
    NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: local.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
    RUN_DB_TESTS: "1",
    AGENCY_DB_CONTAINER: container,
    AGENCY_DB_PORT: String(requestedBase),
    ALLOW_REMOTE_DB_TESTS: "0",
    RUN_LIVE_API: "0",
    RESEND_API_KEY: "", STRIPE_SECRET_KEY: "", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", CRON_SECRET: "",
  };
  const report = path.join(tempRoot, "database-results.json");
  const suites = [
    "src/lib/actions/api-keys.db.test.ts",
    "src/lib/booking/__tests__/booking-db.test.ts",
    "src/lib/leads/prospect-to-onboarding-journey.db.test.ts",
    "src/lib/mobile-field-pilot.db.test.ts",
    "src/lib/purchasing-db.test.ts",
  ];
  command(vitestBin, [
    "run", ...suites, "--reporter=verbose", "--reporter=json", "--outputFile.json=" + report,
  ], { env });
  const results = JSON.parse(readFileSync(report, "utf8"));
  if (results.testResults.length !== suites.length || results.testResults.some((suite) =>
    !suite.assertionResults.length || suite.assertionResults.some((item) => item.status !== "passed"))) {
    throw new Error("Required database tests did not all execute and pass.");
  }
  // Real authenticated sockets; guarded runner-owned loopback fixtures only.
  command(process.execPath, ["--experimental-strip-types", "scripts/field-chat-realtime.mjs"], { env });
} finally {
  if (attemptedStart) {
    const stopped = spawnSync(supabaseBin, ["stop", "--workdir", tempRoot, "--no-backup"], { cwd: root, stdio: "inherit" });
    if (stopped.status !== 0) throw new Error("Disposable stack cleanup failed. Inspect " + tempRoot);
  }
  rmSync(tempRoot, { recursive: true, force: true });
}
