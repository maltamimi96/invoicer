import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": path.resolve(root, "src") } },
  test: {
    setupFiles: [],
    environment: "node",
    include: [
      "src/lib/leads/intake-input.test.ts",
      "src/lib/leads/legacy-ingest.test.ts",
      "src/lib/mcp/tools/create-lead.test.ts",
      "src/app/api/v1/leads/route.test.ts",
    ],
  },
});
