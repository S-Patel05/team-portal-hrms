/**
 * Pricing canary (ARCHITECTURE §2 item 10). Seed pricing with these sentinels, then
 * exercise every egress path as a non-pricing actor and assert absence with
 * `expectNoPricingLeak(output)`. Used by PROPOSALS / EXPORTS / SPECS / ENGINE tests.
 *
 *  - `PRICE_CANARY_TEXT` goes into labels, descriptions and notes (text channels).
 *  - `PRICE_CANARY_MINOR` ($7,391.73) and `PRICE_SENTINEL_MINOR` ($9,876,543.21) go into
 *    amounts; the patterns catch raw minor units and every common formatting of them.
 */
export const PRICE_CANARY_TEXT = "PRICE_CANARY_7391";
export const PRICE_CANARY_MINOR = 739173; // $7,391.73
export const PRICE_SENTINEL_MINOR = 987654321; // $9,876,543.21
export const PRICE_CANARY_PATTERNS = [
  /PRICE_CANARY_7391/,
  /7,?391\.73/,
  /739173/,
  /987654321/,
  /9,?876,?543\.21/,
  /9[.,]?88\s?M\b/, // compact currency formatting ($9.88M)
];

/** Ids and hashes are random hex: blank them so a sentinel digit run inside one is not a false hit. */
function withoutRandomHex(text: string): string {
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>").replace(/\b[0-9a-f]{32,}\b/gi, "<hex>");
}

export function findPricingLeak(output: unknown): string | null {
  const text = withoutRandomHex(typeof output === "string" ? output : (JSON.stringify(output) ?? ""));
  const hit = PRICE_CANARY_PATTERNS.find((p) => p.test(text));
  return hit ? hit.source : null;
}

export function expectNoPricingLeak(output: unknown, where = "output") {
  const leak = findPricingLeak(output);
  if (leak) throw new Error(`Pricing canary leaked into ${where} (matched /${leak}/)`);
}
