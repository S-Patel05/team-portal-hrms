/**
 * Deployment configuration smoke tests (no Docker needed): the compose file passes every
 * variable the app needs into the containers, never pins web/worker to the database
 * owner, and no env file can reach a Docker build context. Plus the pure client-IP rule.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { roleStatements, sqlLiteral, assertRoleName, PRICING_USAGE_QUERY } from "@/platform/db/roles";

const root = process.cwd();
const compose = readFileSync(path.join(root, "docker-compose.yml"), "utf8");

/** Keys of a top-level YAML mapping block (2-space indented) that starts at `header`. */
function blockKeys(text: string, header: RegExp): Map<string, string> {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => header.test(l));
  expect(start).toBeGreaterThanOrEqual(0);
  const out = new Map<string, string>();
  const indent = (lines[start].match(/^\s*/)?.[0].length ?? 0) + 2;
  for (const l of lines.slice(start + 1)) {
    if (l.trim() === "" || l.trim().startsWith("#")) continue;
    const lead = l.match(/^\s*/)?.[0].length ?? 0;
    if (lead < indent) break;
    if (lead > indent) continue;
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*|<<):\s*(.*)$/.exec(l);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

describe("docker-compose.yml", () => {
  const appEnv = blockKeys(compose, /^x-app-env:/);
  it("has no duplicate keys in the shared env block (docker compose refuses them)", () => {
    const lines = compose.split("\n");
    const start = lines.findIndex((l) => /^x-app-env:/.test(l));
    const keys: string[] = [];
    for (const l of lines.slice(start + 1)) {
      if (l.trim() === "" || l.trim().startsWith("#")) continue;
      if (!/^ {2}\S/.test(l)) break;
      const m = /^ {2}([A-Za-z_][A-Za-z0-9_]*):/.exec(l);
      if (m) keys.push(m[1]);
    }
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("passes bootstrap, logging, pool and proxy settings into every app container", () => {
    for (const key of ["BOOTSTRAP_SUPER_ADMIN_EMAILS", "BOOTSTRAP_SUPER_ADMIN_EMAIL", "LOG_LEVEL", "DATABASE_POOL_MAX", "DEMO_TRUST_FORWARDED_HOST", "TRUSTED_PROXY_HOPS"]) {
      expect(appEnv.has(key), key).toBe(true);
      expect(appEnv.get(key)).toContain(`\${${key}`);
    }
  });

  it("web and worker use an overridable app-role URL, never the hard-coded owner", () => {
    const url = appEnv.get("DATABASE_URL") ?? "";
    expect(url.startsWith("${DATABASE_URL:-")).toBe(true);
    expect(url).not.toContain("POSTGRES_USER");
    expect(url).toContain("APP_DB_ROLE");
    expect(appEnv.get("PRICING_DATABASE_URL") ?? "").toContain("PRICING_DB_ROLE");
  });

  it("only the migrate job connects as the owner, and it applies the role split", () => {
    const migrate = compose.slice(compose.indexOf("\n  migrate:"), compose.indexOf("\n  web:"));
    expect(migrate).toMatch(/DATABASE_URL: \$\{MIGRATE_DATABASE_URL:-postgres:\/\/\$\{POSTGRES_USER/);
    expect(migrate).toContain("scripts/db-roles.ts");
    expect(migrate).not.toMatch(/\["pnpm"/); // no corepack download at container start
  });

  it("only the worker receives the vault private keys, and it gets a stop grace period", () => {
    const worker = compose.slice(compose.indexOf("\n  worker:"), compose.indexOf("\nvolumes:"));
    const web = compose.slice(compose.indexOf("\n  web:"), compose.indexOf("\n  worker:"));
    expect(worker).toContain("VAULT_PRIVATE_KEYS");
    expect(web).not.toMatch(/^\s+VAULT_PRIVATE_KEYS:/m);
    expect(appEnv.has("VAULT_PRIVATE_KEYS")).toBe(false);
    expect(worker).toMatch(/stop_grace_period: (\d+)s/);
    expect(Number(/stop_grace_period: (\d+)s/.exec(worker)?.[1])).toBeGreaterThan(20);
  });
});

describe("Docker build context", () => {
  const ignore = readFileSync(path.join(root, ".dockerignore"), "utf8").split("\n").map((l) => l.trim());
  it("excludes every env file except the example", () => {
    expect(ignore).toContain(".env*");
    expect(ignore).toContain("!.env.example");
  });
  it("both Dockerfiles refuse to build with an env file present, and the worker needs no pnpm at runtime", () => {
    for (const f of ["docker/web.Dockerfile", "docker/worker.Dockerfile"]) {
      const text = readFileSync(path.join(root, f), "utf8");
      expect(text, f).toMatch(/refusing to build: \$f is in the build context/);
      expect(text, f).toContain("COREPACK_HOME=/opt/corepack");
    }
    const worker = readFileSync(path.join(root, "docker/worker.Dockerfile"), "utf8");
    expect(worker).toMatch(/CMD \["node", "node_modules\/tsx\/dist\/cli\.mjs"/);
    expect(worker).toMatch(/corepack prepare pnpm@\d+\.\d+\.\d+ --activate/);
  });
});

describe("database role SQL", () => {
  it("escapes passwords and refuses odd role names", () => {
    expect(sqlLiteral("it's")).toBe("'it''s'");
    expect(() => assertRoleName("app_rw; drop table x")).toThrow();
    expect(() => roleStatements({ app: "same", pricing: "same" }, { app: "x".repeat(16), pricing: "y".repeat(16) })).toThrow(/differ/);
  });
  it("never grants the app role anything on pricing and protects the audit log", () => {
    const all = roleStatements({ app: "app_rw", pricing: "pricing_rw" }, { app: "a".repeat(20), pricing: "b".repeat(20) }).join("\n");
    expect(all).not.toMatch(/GRANT[^\n]*SCHEMA pricing TO app_rw/);
    expect(all).toContain("REVOKE ALL ON SCHEMA pricing FROM app_rw");
    expect(all).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM app_rw");
    expect(PRICING_USAGE_QUERY).toContain("has_schema_privilege(current_user");
  });
});

// Client IP resolution (TRUSTED_PROXY_HOPS) is covered by tests/unit/client-ip.test.ts.
