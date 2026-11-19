import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    setupFiles: [],
    environment: "node",
    include: ["src/lib/tasks/*.test.ts", "src/lib/leads/calendar-followups.test.ts"],
  },
});
