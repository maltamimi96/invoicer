import { defineConfig } from "vitest/config";
export default defineConfig({ envDir: false, test: { setupFiles: [], environment: "node", include: ["src/lib/lead-stage-visibility.test.ts"] } });
