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
      "src/lib/lifecycle/inbound-review-resolution.test.ts",
      "src/lib/lifecycle/inbound-review-reads.test.ts",
      "src/lib/lifecycle/inbound-review-source-contract.test.ts",
      "src/lib/mobile-inbound-review-contract.test.ts",
      "src/lib/actions/inbound-reviews.test.ts",
      "src/lib/mcp/tools/inbound-reviews.test.ts",
      "src/lib/assistant/inbound-review-policy.test.ts",
      "src/components/leads/inbound-review-resolution-form.test.ts",
      "src/lib/api-auth.test.ts",
    ],
  },
});
