import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  test: {
    setupFiles: [],
    environment: "node",
    include: ["src/lib/schedule/calendar-date.test.ts"],
  },
});
