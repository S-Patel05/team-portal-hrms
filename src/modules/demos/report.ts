/** Validation report stored with every demo version (DEMO-02). Client-safe. */
export interface DemoValidationReport {
  ok: boolean;
  bytes: number;
  sha256: string;
  /** Static lint failures (network APIs, external URLs, storage, frame escape, canaries…). */
  static: string[];
  /** JSON Schema failures against demo-config.schema.json. */
  schema: string[];
  /** Referential failures (unknown modules, roles, tiers, requirement IDs…). */
  refs: string[];
  warnings: string[];
  /** Network requests attempted during the headless run (any = failure). */
  network: string[];
  /** Console errors/warnings and page errors during the headless run (CSP violations land here). */
  console: string[];
  /** Screens rendered: tiers × roles × modules. */
  screens: number;
  /** Serious/critical axe violations, or a note that axe was not available. */
  axe: string[];
  axeRan: boolean;
  durationMs: number;
  /** PNG thumbnail of the default home screen (data URL), when captured. */
  thumbnail?: string | null;
}
