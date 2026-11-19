import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    setupFiles: [],
    include: [
      "src/lib/lifecycle/lead-webhook-*.test.ts",
      "src/lib/mcp/tools/lead-webhook-tools.test.ts",
      "src/lib/webhook-destination.test.ts",
      "src/lib/actions/webhooks.security.test.ts",
      "src/app/api/cron/lead-lifecycle-webhooks/route.test.ts",
      "scripts/with-local-supabase.webhook-containment.test.ts",
    ],
  },
});

