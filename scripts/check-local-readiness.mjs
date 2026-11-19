const MARKER = "kirei-app-server-v1";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function localBaseUrl() {
  const base = new URL(process.env.KIREI_LOCAL_APP_URL || "http://127.0.0.1:3000");
  if (base.protocol !== "http:" || !LOOPBACK.has(base.hostname) || base.username || base.password) {
    throw new Error(`Refusing non-loopback readiness target: ${base.origin}`);
  }
  return base;
}

async function fetchWithTimeout(url, timeoutMs) {
  return fetch(url, {
    cache: "no-store",
    credentials: "omit",
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function waitUntilReady(base) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetchWithTimeout(new URL("/app-reachability", base), 2_000);
      if (response.ok && (await response.text()) === MARKER) return;
    } catch {
      // The local process may still be starting; retry only within the budget.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("Local Kirei did not become ready within 60 seconds.");
}

async function main() {
  const base = localBaseUrl();
  if (process.argv.includes("--print-target")) {
    console.log(new URL("/app-reachability", base).href);
    return;
  }

  await waitUntilReady(base);
  console.log(
    "Local Kirei reachability marker is ready. Protected UI routes were not requested or compiled by this check.",
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
