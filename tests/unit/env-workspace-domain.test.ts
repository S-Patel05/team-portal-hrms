import { describe, expect, it } from "vitest";
import { z } from "zod";

// Mirror of the GOOGLE_WORKSPACE_DOMAIN transform in src/platform/env.ts (kept in sync by the schema test below).
import { envSchemaForTests } from "@/platform/env";

describe("GOOGLE_WORKSPACE_DOMAIN normalization", () => {
  const parse = (v: string) => envSchemaForTests.shape.GOOGLE_WORKSPACE_DOMAIN.parse(v);
  it.each([
    ["example.com", "example.com"],
    ["@example.com", "example.com"],
    [" Example.COM ", "example.com"],
    ['"example.com"', "example.com"],
    ["https://example.com/", "example.com"],
    ["example.com.", "example.com"],
  ])("normalizes %s", (input, expected) => {
    expect(parse(input)).toBe(expected);
  });
  it("rejects values that are not a domain", () => {
    expect(() => parse("not a domain")).toThrow();
  });
  it("has no default: unset or blank means no Workspace domain", () => {
    expect(parse(undefined as unknown as string)).toBeUndefined();
    expect(parse("")).toBeUndefined();
    expect(parse("  ")).toBeUndefined();
  });
  it("is a zod schema", () => {
    expect(envSchemaForTests).toBeInstanceOf(z.ZodObject);
  });
});
