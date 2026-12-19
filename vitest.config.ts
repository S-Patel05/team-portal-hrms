import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(__dirname, "tests/helpers/empty-module.ts") },
      { find: /^client-only$/, replacement: path.resolve(__dirname, "tests/helpers/empty-module.ts") },
      { find: /^@\//, replacement: path.resolve(__dirname, "src") + "/" },
    ],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/helpers/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    pool: "forks",
    coverage: { provider: "v8", include: ["src/platform/**", "src/modules/**"], reporter: ["text-summary", "html"] },
  },
});
