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
  // Rehearse only the three field migrations on the older schema in the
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
  const snapshot = `SELECT jsonb_build_object(
    'tasks', (SELECT jsonb_agg(t ORDER BY t.id) FROM public.tasks t),
    'jobs', (SELECT jsonb_agg(w ORDER BY w.id) FROM public.work_orders w),
    'updates', (SELECT jsonb_agg(u ORDER BY u.id) FROM public.work_order_updates u)
  ) AS records`;
  const install = `\\set standalone_messaging true
    CREATE TEMP TABLE before_install AS ${snapshot};
    ${migrations}
    SELECT is((${snapshot}), (SELECT records FROM before_install), 'install preserves existing job, task and update rows');`;
  command(supabaseBin, ["db", "reset", "--local", "--version", "20260813100000", "--no-seed", "--workdir", tempRoot]);
  renameSync(tests, allTests);
  mkdirSync(tests);
  const rehearsal = path.join(tests, "field_messaging_standalone.sql");
  writeFileSync(rehearsal, suite.replace(marker, () => install));
  command(supabaseBin, ["test", "db", "--workdir", tempRoot]);
  renameSync(tests, path.join(tempRoot, "standalone-tests"));
  renameSync(allTests, tests);

  command(supabaseBin, ["db", "reset", "--local", "--workdir", tempRoot]);
  command(supabaseBin, ["test", "db", "--workdir", tempRoot]);

  const env = {
    ...process.env,
    SUPABASE_URL: local.API_URL,
    NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: local.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
    RUN_DB_TESTS: "1",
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
  ];
  command(vitestBin, [
    "run", ...suites, "--reporter=verbose", "--reporter=json", "--outputFile.json=" + report,
  ], { env });
  const results = JSON.parse(readFileSync(report, "utf8"));
  if (results.testResults.length !== suites.length || results.testResults.some((suite) =>
    !suite.assertionResults.length || suite.assertionResults.some((item) => item.status !== "passed"))) {
    throw new Error("Required database tests did not all execute and pass.");
  }
} finally {
  if (attemptedStart) {
    const stopped = spawnSync(supabaseBin, ["stop", "--workdir", tempRoot, "--no-backup"], { cwd: root, stdio: "inherit" });
    if (stopped.status !== 0) throw new Error("Disposable stack cleanup failed. Inspect " + tempRoot);
  }
  rmSync(tempRoot, { recursive: true, force: true });
}
