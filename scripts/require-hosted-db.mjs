// Fail before loading Supabase, probing ports or allocating test resources.
if (process.platform !== "linux" || process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
  console.error("Database checks require GitHub-hosted Linux. Keep Docker and local Supabase off.");
  process.exit(1);
}
