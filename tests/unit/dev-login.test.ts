import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { devLoginEnabled, isDevLoginEnabled } from "@/platform/auth/dev-login-guard";

describe("dev-only login guard (contract §6)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is never enabled in production, even with DEV_LOGIN=1", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "production", DEV_LOGIN: "1" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "production", DEV_LOGIN: "true" })).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEV_LOGIN", "1");
    expect(devLoginEnabled()).toBe(false);
  });

  it("requires DEV_LOGIN=1 outside production", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "development", DEV_LOGIN: "1" })).toBe(true);
    expect(isDevLoginEnabled({ NODE_ENV: "development", DEV_LOGIN: "0" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "development" })).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_LOGIN", "1");
    expect(devLoginEnabled()).toBe(true);
  });

  it("registers the dev endpoint only behind the guard, re-checks inside it, and the UI is gated server-side", () => {
    const root = path.resolve(__dirname, "../..");
    const server = readFileSync(path.join(root, "src/platform/auth/server.ts"), "utf8");
    expect(server).toMatch(/plugins:\s*\[\.\.\.\(devLoginEnabled\(\) \? \[devLoginPlugin\(\)\] : \[\]\)/);
    expect(server).toMatch(/if \(!devLoginEnabled\(\)\) throw new APIError\("NOT_FOUND"\)/);
    const page = readFileSync(path.join(root, "src/app/(auth)/sign-in/page.tsx"), "utf8");
    expect(page).toMatch(/devLoginEnabled\(\) \? await listDevLoginEmployees\(\) : null/);
    // The guard short-circuits on the build-time-inlined NODE_ENV literal.
    const guard = readFileSync(path.join(root, "src/platform/auth/dev-login-guard.ts"), "utf8");
    expect(guard).toMatch(/if \(process\.env\.NODE_ENV === "production"\) return false;/);
  });
});
