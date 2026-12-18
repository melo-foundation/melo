import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  define: { MELO_DEV_SWITCHES: "true" },
  test: {
    setupFiles: ["src/test-setup.ts"],
    globalSetup: ["src/test-global.ts"],
    exclude: [...configDefaults.exclude, "**/*.real.test.ts"],
    testTimeout: process.env.CI ? 30_000 : 5_000,
  },
});
