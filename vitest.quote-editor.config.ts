import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({ envDir: false, resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } }, test: { setupFiles: [], environment: "node", include: ["src/lib/quote-editor-update.test.ts", "src/lib/quote-conversion-policy.test.ts", "src/lib/lifecycle/quote-share.test.ts"] } });
