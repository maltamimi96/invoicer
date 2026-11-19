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
      "src/lib/lifecycle/inbound-enquiry-envelope.test.ts",
      "src/lib/lifecycle/inbound-enquiry-command.test.ts",
      "src/lib/lifecycle/inbound-source-contract.test.ts",
    ],
  },
});
