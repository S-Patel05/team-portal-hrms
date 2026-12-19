import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

// Unit tests run against WXT's in-memory `browser` (fakeBrowser: real storage behaviour).
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
  },
});
