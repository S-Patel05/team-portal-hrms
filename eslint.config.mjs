import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Pricing boundary (contract §3, PROP-04). ALLOWLIST: outside `src/modules/pricing/**`, the only
 * pricing files anyone may import are the registry entry points (jobs, palette, widgets, seed,
 * triggers, notifications, approvals, files). Tables, services, actions, lib, components, the
 * public API and the pricing DB client are all off limits, except in the two zones below.
 */
const REGISTRY_ENTRIES = "jobs|palette|widgets|seed|triggers|notifications|approvals|files";
const pricingBoundary = (extra = "") => ({
  // "@/modules/pricing/…", "../../modules/pricing/…" and module-relative "../pricing/…" alike
  regex: `((^|/)modules/|^(\\.\\./)+)pricing(?!/(${REGISTRY_ENTRIES}${extra})$)(/.*)?$|(^|/)db/pricing-client$`,
  message:
    "Pricing is structurally isolated (contract §3, PROP-04). Only src/modules/pricing/** may import pricing tables, services or the pricing client. Registries may import its jobs/palette/widgets/seed/triggers/notifications/approvals/files entry points; the proposal pricing route may import pricing components; exports/share may import modules/pricing/public.",
});
const PRICING_BOUNDARY = pricingBoundary();
/** Browser-extension boundary (EXT-10): modules whose data must never reach /api/ext/v1. */
const EXT_BOUNDARY = {
  regex: "((^|/)modules/|^(\\.\\./)+)(pricing|proposals|payroll|finance|vault|ai|exports|share|demos|generation|brandkit)(/.*)?$|(^|/)db/pricing-client$",
  message:
    "The browser-extension API never reaches pricing, proposals, payroll, finance, vault, AI or client documents (EXT-10). Expose what the extension needs through a module service that returns work names and no money.",
};
/**
 * My space privacy boundary (ME-01): personal to-dos, notes and reminders never feed AI context,
 * search, audit, reports, EOD prefill, exports or chat. These modules may not import it at all.
 */
const MYSPACE_BOUNDARY = {
  regex: "((^|/)modules/|^(\\.\\./)+)myspace(/.*)?$",
  message: "My space is private to its owner (ME-01): AI, search, audit, reports, EOD, exports and chat never read it.",
};
const MYSPACE_PRIVATE_ZONE = [
  "src/modules/{ai,engine,generation,specs,proposals,demos,render,clients,connectors,audit-ui,eod,chat,dashboards,org,approvals-ui,notifications-ui}/**/*.{ts,tsx}",
  "src/platform/{audit,ai}/**/*.{ts,tsx}",
];
const DB_FROM_UI = { group: ["drizzle-orm", "drizzle-orm/*", "@/platform/db/client"], message: "Query through a module service (Actor-first DAL), not from app/ or components/." };
/** The proposal's pricing route renders the manager pricing workspace (and no other route may). */
const PRICING_ROUTE = "src/app/**/proposals/*/pricing/**/*.{ts,tsx}";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".claude/**",
    ".planning/**",
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "drizzle/**",
    ".data/**",
    "coverage/**",
    "src/components/ui/**",
    "src/hooks/**",
    "extension/.output/**",
    "extension/.wxt/**",
    "extension/test-results/**",
    "extension/playwright-report/**",
  ]),
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" }],
    },
  },
  // Pricing boundary: everything except the pricing module itself (and the drizzle config).
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/modules/pricing/**", "src/platform/db/pricing-client.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [PRICING_BOUNDARY] }] },
  },
  // Pages, layouts and client components never touch the database directly.
  {
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["src/app/api/**", "src/app/(app)/dashboard/foundation-widgets.tsx", "src/components/shell/actions.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [PRICING_BOUNDARY, DB_FROM_UI] }] },
  },
  // Zone 1: the proposal pricing route may render pricing components (never tables, services or the client).
  {
    files: [PRICING_ROUTE],
    rules: { "no-restricted-imports": ["error", { patterns: [pricingBoundary("|components/[^/]+"), DB_FROM_UI] }] },
  },
  // My space privacy zone (ME-01): the modules that build AI context, search, audit, reports and
  // EOD prefill never import My space.
  {
    files: MYSPACE_PRIVATE_ZONE,
    rules: { "no-restricted-imports": ["error", { patterns: [PRICING_BOUNDARY, MYSPACE_BOUNDARY] }] },
  },
  // Zone 2: client-facing exports and share links reach priced copies only through the audited public API (PROP-06).
  {
    files: ["src/modules/exports/**/*.{ts,tsx}", "src/modules/share/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [pricingBoundary("|public"), MYSPACE_BOUNDARY] }] },
  },
  // Zone 3: the browser-extension API (EXT-10) never reaches pricing, proposals, payroll,
  // finance, vault or client documents, not even their registry entry points.
  {
    files: ["src/modules/ext-api/**/*.{ts,tsx}", "src/app/api/ext/**/*.{ts,tsx}", "src/modules/devices/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [PRICING_BOUNDARY, EXT_BOUNDARY] }] },
  },
  // The Chrome extension (extension/) is its own package: from the portal it may import the API
  // contract (through the `@kw/contract` alias) and nothing else, so no server code is bundled.
  {
    files: ["extension/**/*.{ts,tsx,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(\\.\\./)+src/|^@/(platform|modules|app|contracts)(/|$)",
              message: "The extension imports only the portal's API contract, through @kw/contract (EXT-10).",
            },
          ],
        },
      ],
    },
  },
  // The extension contract is shared with the extension package: zod only, nothing server-side.
  {
    files: ["src/contracts/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "^(?!zod$).+", message: "Contracts are shared with the extension: import zod only." }] }] },
  },
]);

export default eslintConfig;
