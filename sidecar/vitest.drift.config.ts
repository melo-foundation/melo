import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { MELO_DEV_SWITCHES: "true" },
  test: {
    include: ["drift/**/*.drift.ts"],
    globalSetup: ["src/test-global.ts"],
    testTimeout: 120_000,
    hookTimeout: 300_000,
    retry: 2,
    fileParallelism: false,
  },
});
