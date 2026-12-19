/**
 * Demo contract after the kit refresh (DEMO-01/02, DEMO-STYLE-KIT §2/§4/§6, DOC-STYLE A3, BUILD-CONTRACT §9):
 * client-facing tier names, schema-valid tier ids shared by prompt/fixture/server stamping, Ajv schema stage,
 * the demo-origin hostname rule, and fixture people that are never company staff or seeded client contacts.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { renderClientView } from "@/modules/specs/model/export";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { SEED_EMPLOYEES } from "@/platform/seed/base";
import { SEED_CLIENTS } from "@/modules/clients/seed";
import { demoOriginProblem } from "@/platform/env";
import { buildBrief, suggestTiers, type DemoBrief } from "@/modules/demos/brief";
import { buildFixtureConfig } from "@/modules/demos/fixture";
import { loadDemoKit, scriptBlock, type DemoKit } from "@/modules/demos/kit";
import { demoTierId, refChecks, tierNameProblem } from "@/modules/demos/refs";
import { validateConfigSchema } from "@/modules/demos/validate";
import type { DemoConfig } from "@/modules/demos/config";
import type { Block } from "@/modules/specs/model/blocks";

const view = renderClientView({
  documentId: "00000000-0000-7000-8000-000000000001",
  title: "TableTop v2 Restaurant System",
  projectName: "TableTop v2 Restaurant System",
  versionLabel: "v3 · Baseline 2",
  state: "baselined",
  contentHash: "a".repeat(64),
  blocks: restaurantSpecV1().blocks,
});
// Allocate keys like the server does, so requirement IDs (and therefore brief modules) exist.
let keyNo = 0;
const keyed = view.blocks.map((b) => ("reqKey" in b ? { ...b, reqKey: `${b.type === "user_story" ? "US" : b.type === "nfr" ? "NFR" : "REQ"}-TABL-${String(++keyNo).padStart(3, "0")}` } : b)) as Block[];
const brief = buildBrief({ blocks: keyed, client: "Saffron House Restaurants", project: "TableTop v2 Restaurant System", documentTitle: "TableTop v2 Restaurant System", specVersion: "v3 · Baseline 2", contentHash: "a".repeat(64) });
const tiersOf = (b: DemoBrief) => suggestTiers(b).map((t) => ({ key: demoTierId(t.key), name: t.name, moduleIds: t.moduleIds.map((x) => b.modules.find((m) => m.blockId === x)!.id) }));

/** Every seeded staff member (legal and work names) and every seeded client contact. */
const forbiddenNames = [
  ...SEED_EMPLOYEES.flatMap((e) => [`${e.first} ${e.last}`, ...(e.work ? [e.work] : [])]),
  "Oliver Grant", // EMP-014, seeded by the org module
  ...SEED_CLIENTS.flatMap((c) => c.contacts.map((p) => p.name)),
  "Dana Ruiz", // Bluewater Yacht Services contacts (generation seed)
  "Luis Ortega",
];

let kit: DemoKit;
beforeAll(async () => {
  kit = await loadDemoKit();
});

describe("demo fixture people (BUILD-CONTRACT §9)", () => {
  const variants: [string, DemoBrief][] = [
    ["restaurant pack, PKR", { ...brief, currency: "PKR", locale: "en-PK" }],
    ["restaurant pack, USD", { ...brief, currency: "USD", locale: "en-US" }],
    [
      "generic pack, USD",
      { ...brief, currency: "USD", locale: "en-US", project: "Harbor service portal", documentTitle: "Service portal", glossary: [], modules: brief.modules.map((m, i) => ({ ...m, title: `Work area ${i + 1}` })) },
    ],
    [
      "generic pack, PKR",
      { ...brief, currency: "PKR", locale: "en-PK", project: "Fleet desk", documentTitle: "Fleet desk", glossary: [], modules: brief.modules.map((m, i) => ({ ...m, title: `Work area ${i + 1}` })) },
    ],
  ];
  for (const [label, b] of variants) {
    it(`contains no staff names (legal or work) and no seeded client contacts: ${label}`, () => {
      const tiers = tiersOf(b);
      for (const t of tiers) {
        const json = JSON.stringify(buildFixtureConfig({ brief: b, tiers, tierKey: t.key }));
        for (const name of forbiddenNames) expect(json, `${label}: ${name}`).not.toContain(name);
      }
    });
  }
});

describe("client-facing tier names: both styles allowed (user decision 2026-11-24)", () => {
  it("accepts tier names and outcome names; refuses only empty and over-long names", () => {
    for (const ok of ["Basic", "pro", "MAX", "Pro tier", "Premium", "LAUNCH Essential", "Jobs", "Jobs + billing", "Full desk", "POS and stock", "Full Restaurant System"]) expect(tierNameProblem(ok), ok).toBeNull();
    // 40 characters is the only length rule (user decision 2026-11-24); the switcher shortens long names for display.
    expect(tierNameProblem("Orders, stock, books and payroll")).toBeNull();
    expect(tierNameProblem("Restaurant operations suite")).toBeNull();
    expect(tierNameProblem("Orders, stock, books, payroll and reporting")).toMatch(/40 characters/);
    expect(tierNameProblem("  ")).toMatch(/needs a client-facing name/);
  });

  it("referential checks pass a config whose tiers are named Basic, Pro and Max", () => {
    const tiers = tiersOf(brief);
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[0].key });
    expect(refChecks(cfg, [], [])).toEqual([]);
    const renamed: DemoConfig = { ...cfg, tiers: cfg.tiers.map((t, i) => ({ ...t, name: ["Basic", "Pro", "Max"][i] ?? t.name })) };
    expect(refChecks(renamed, [], [])).toEqual([]);
    expect(validateConfigSchema(kit.schema, renamed)).toEqual([]);
  });

  it("the kit example config and skeleton example are valid, and the schema allows both styles", () => {
    const example = kit.exampleConfig as unknown as DemoConfig;
    expect(example.tiers.map((t) => t.name)).toEqual(["Jobs", "Jobs + billing", "Full desk"]);
    const inline = JSON.parse(scriptBlock(kit.skeleton, "kw-config") ?? "{}") as DemoConfig;
    for (const t of inline.tiers) expect(tierNameProblem(t.name), t.name).toBeNull();
    expect(JSON.stringify(kit.schema)).toContain("never refused by word");
    expect(JSON.stringify(kit.schema)).not.toContain("Never the internal codes Basic, Pro or Max");
  });
});

describe("tier ids shared by the prompt, the fixture and the server", () => {
  it("normalises any scope key to a schema-valid id, idempotently", () => {
    const keys = ["basic", "Jobs + billing", "0190e2a4-5c1d-7a3b-9f00-1234567890ab", "__x__", ""];
    for (const k of keys) {
      const id = demoTierId(k);
      expect(id, k).toMatch(/^[a-z][a-z0-9_-]{0,31}$/);
      expect(demoTierId(id)).toBe(id);
    }
    expect(demoTierId("basic")).toBe("basic");
  });

  it("the deterministic fixture keeps the normalised ids, so server name stamping finds every tier", () => {
    const tiers = tiersOf(brief).map((t, i) => ({ ...t, key: demoTierId(`0190e2a4-5c1d-7a3b-9f00-00000000000${i}`) }));
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[1].key });
    expect(cfg.tiers.map((t) => t.id)).toEqual(tiers.map((t) => t.key));
    expect(cfg.defaultTier).toBe(tiers[1].key);
  });
});

describe("schema stage (Ajv 2020, as the kit validator)", () => {
  it("accepts the fixture and reports readable errors for a broken config", () => {
    const tiers = tiersOf(brief);
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[0].key });
    expect(validateConfigSchema(kit.schema, cfg)).toEqual([]);
    const broken = { ...cfg, surprise: true, tiers: [{ ...cfg.tiers[0], name: "A version name that is far longer than forty characters" }, ...cfg.tiers.slice(1)] };
    const errors = validateConfigSchema(kit.schema, broken);
    expect(errors.join("\n")).toMatch(/unknown property "surprise"/);
    expect(errors.join("\n")).toMatch(/\/tiers\/0\/name must NOT have more than 40 characters/);
  });
});

describe("demo origin (DEMO-02)", () => {
  it("must not share a hostname with the portal, whatever the port", () => {
    expect(demoOriginProblem("http://localhost:3001", "http://localhost:3000")).toMatch(/different hostname/);
    expect(demoOriginProblem("https://portal.example.com", "https://PORTAL.example.com:8443")).toMatch(/different hostname/);
    expect(demoOriginProblem("http://demos.localhost:3000", "http://localhost:3000")).toBeNull();
    expect(demoOriginProblem("http://127.0.0.1:3542", "http://localhost:3542")).toBeNull();
    expect(demoOriginProblem("https://demos.example.com", "https://portal.example.com")).toBeNull();
  });
});
