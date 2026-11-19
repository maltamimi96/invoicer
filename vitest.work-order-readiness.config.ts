import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  test: {
    setupFiles: [],
    environment: "node",
    include: ["src/lib/work-orders/readiness-command.test.ts"],
  },
});

