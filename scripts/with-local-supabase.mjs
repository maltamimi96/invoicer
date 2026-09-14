import { spawnSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const bin = (name) => path.join(root, "node_modules", ".bin", name);

function unquote(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed);
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function localSupabaseEnv() {
  const status = spawnSync(bin("supabase"), ["status", "-o", "env"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024,
  });

  if (status.status !== 0) {
    throw new Error(
      "The local Supabase stack is not available. Run `npm run db:local` first.",
    );
  }

  const values = {};
  for (const line of status.stdout.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = unquote(match[2]);
  }

  const apiUrl = values.API_URL;
  const anonKey = values.ANON_KEY;
  const serviceRoleKey = values.SERVICE_ROLE_KEY;
  if (!apiUrl || !anonKey || !serviceRoleKey) {
    throw new Error("Local Supabase did not report its required API credentials.");
  }

  let hostname;
  try {
    hostname = new URL(apiUrl).hostname;
  } catch {
    throw new Error("Local Supabase reported an invalid API URL.");
  }

  if (!new Set(["127.0.0.1", "localhost", "::1"]).has(hostname)) {
    throw new Error(
      `Refusing to continue: Supabase resolved to non-local host ${hostname}.`,
    );
  }

  return {
    ...process.env,
    SUPABASE_URL: apiUrl,
    NEXT_PUBLIC_SUPABASE_URL: apiUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
    ALLOW_REMOTE_DB_TESTS: "0",
    RUN_LIVE_API: "0",
  };
}

function run(command, args, env) {
  const result = spawnSync(bin(command), args, {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

try {
  const mode = process.argv[2];
  const extraArgs = process.argv.slice(3);
  const env = localSupabaseEnv();

  if (mode === "dev") {
    run("next", ["dev", ...extraArgs], env);
  } else if (mode === "test-db") {
    run("vitest", ["run", ...extraArgs], { ...env, RUN_DB_TESTS: "1" });
  } else {
    throw new Error("Expected mode `dev` or `test-db`.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
