import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    setupFiles: [],
    environment: "node",
    include: [
      "src/lib/lifecycle/quotes.test.ts",
      "src/lib/mcp/tools/accepted-quote-work-order.test.ts",
      "src/lib/quote-work-order-source-contract.test.ts",
    ],
  },
});
