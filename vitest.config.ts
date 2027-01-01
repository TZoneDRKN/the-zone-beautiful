import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@the-zone-beautiful/core": resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@the-zone-beautiful/lang-js": resolve(import.meta.dirname, "packages/lang-js/src/index.ts"),
      "@the-zone-beautiful/lang-web": resolve(import.meta.dirname, "packages/lang-web/src/index.ts"),
      "@the-zone-beautiful/lang-json": resolve(import.meta.dirname, "packages/lang-json/src/index.ts"),
      "@the-zone-beautiful/lang-python": resolve(import.meta.dirname, "packages/lang-python/src/index.ts"),
      "@the-zone-beautiful/cli": resolve(import.meta.dirname, "packages/cli/src/index.ts")
    }
  },
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "**/test/e2e/**"]
  }
});
