import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    setupFiles: [],
    include: [
      "src/lib/contacts/{email,phone,input,write-boundaries}.test.ts",
      "src/lib/leads/{intake-input,delete}.test.ts",
      "src/lib/leads/deletion-parity-contract.test.ts",
      "src/lib/leads/board-hydration.test.ts",
      "src/lib/prospects/delete.test.ts",
      "src/lib/mcp/tools/create-lead.test.ts",
    ],
  },
});
