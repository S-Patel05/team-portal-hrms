/**
 * Demo config (DEMO-01): the single JSON object the engine emits to drive the portal demo
 * skeleton (`kit/demo-skeleton.html`). The authoritative contract is
 * `kit/demo-config.schema.json` (validated by `json-schema.ts` + `refs.ts`); these types cover
 * the parts the server reads or stamps. Client-safe.
 */
export interface DemoRequirement {
  title: string;
  priority?: string;
  kind?: string;
  story?: string;
}

export interface DemoModule {
  id: string;
  title: string;
  icon?: string;
  group?: string;
  nav?: boolean;
  parent?: string;
  roles?: string[];
  reqs?: string;
  blurb?: string;
  description?: string;
  actions?: Record<string, unknown>[];
  blocks?: Record<string, unknown>[];
}

export interface DemoConfig {
  version: 1;
  meta?: {
    projectKey?: string;
    demoId?: string;
    specVersion?: string;
    scopeSetId?: string;
    tier?: string;
    generatedAt?: string;
    contentHash?: string;
  };
  brand: { product: string; client?: string; builtBy?: string; theme?: "light" | "dark"; accent?: string; logoSvg?: string };
  locale?: { code?: string; currency?: string };
  seed?: number;
  defaultRole?: string;
  defaultTier?: string;
  tierPreview?: boolean;
  icons?: Record<string, string>;
  tones?: Record<string, string>;
  roles: { id: string; name: string; person?: { name: string; title?: string }; home?: string; scope?: Record<string, Record<string, unknown>> }[];
  tiers: { id: string; name: string; modules: string[] }[];
  requirements?: Record<string, DemoRequirement>;
  datasets: Record<string, { rows?: Record<string, unknown>[]; generate?: { count: number; fields: Record<string, Record<string, unknown>> } }>;
  modules: DemoModule[];
}
