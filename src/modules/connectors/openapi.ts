/**
 * Read-only API discovery helpers (pure): summarise an OpenAPI/Swagger document into an
 * endpoint and schema inventory, describe JSON response SHAPES (keys and types, never
 * values), and render findings as markdown for the quarantined reader.
 */

export interface EndpointInfo {
  method: string;
  path: string;
  summary: string;
  operationId: string | null;
  tags: string[];
  pathParams: string[];
  requiredQuery: string[];
  hasBody: boolean;
}

export interface SchemaInfo {
  name: string;
  fields: string[];
}

export interface ApiInventory {
  format: "openapi3" | "swagger2" | "unknown";
  title: string;
  version: string;
  description: string;
  servers: string[];
  securitySchemes: string[];
  endpoints: EndpointInfo[];
  schemas: SchemaInfo[];
}

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

function str(v: unknown, max = 300): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function looksLikeOpenApi(doc: unknown): doc is Record<string, unknown> {
  return typeof doc === "object" && doc !== null && ("openapi" in doc || "swagger" in doc) && "paths" in doc;
}

export function summarizeOpenApi(doc: Record<string, unknown>, limits = { endpoints: 400, schemas: 150 }): ApiInventory {
  const info = (doc.info ?? {}) as Record<string, unknown>;
  const paths = (doc.paths ?? {}) as Record<string, Record<string, unknown>>;
  const endpoints: EndpointInfo[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!item || typeof item !== "object") continue;
    const shared = Array.isArray(item.parameters) ? (item.parameters as Record<string, unknown>[]) : [];
    for (const m of METHODS) {
      const op = item[m] as Record<string, unknown> | undefined;
      if (!op || typeof op !== "object") continue;
      const params = [...shared, ...(Array.isArray(op.parameters) ? (op.parameters as Record<string, unknown>[]) : [])];
      endpoints.push({
        method: m.toUpperCase(),
        path: path.slice(0, 300),
        summary: str(op.summary) || str(op.description, 160),
        operationId: str(op.operationId, 120) || null,
        tags: Array.isArray(op.tags) ? (op.tags as unknown[]).map((t) => str(t, 60)).filter(Boolean) : [],
        pathParams: params.filter((p) => p?.in === "path").map((p) => str(p.name, 60)),
        requiredQuery: params.filter((p) => p?.in === "query" && p.required === true).map((p) => str(p.name, 60)),
        hasBody: Boolean(op.requestBody) || params.some((p) => p?.in === "body"),
      });
      if (endpoints.length >= limits.endpoints) break;
    }
    if (endpoints.length >= limits.endpoints) break;
  }
  const components = (doc.components ?? {}) as Record<string, unknown>;
  const rawSchemas = ((components.schemas ?? doc.definitions ?? {}) as Record<string, Record<string, unknown>>) || {};
  const schemas: SchemaInfo[] = Object.entries(rawSchemas)
    .slice(0, limits.schemas)
    .map(([name, s]) => ({
      name: name.slice(0, 100),
      fields: Object.entries((s?.properties ?? {}) as Record<string, Record<string, unknown>>)
        .slice(0, 60)
        .map(([k, v]) => `${k.slice(0, 60)}: ${str(v?.type, 20) || (v?.$ref ? String(v.$ref).split("/").pop() : "object")}`),
    }));
  const securitySchemes = Object.keys(((components.securitySchemes ?? doc.securityDefinitions ?? {}) as Record<string, unknown>) || {}).slice(0, 20);
  const servers = Array.isArray(doc.servers)
    ? (doc.servers as Record<string, unknown>[]).map((s) => str(s?.url, 200)).filter(Boolean)
    : doc.host
      ? [`${str(doc.host)}${str(doc.basePath)}`]
      : [];
  return {
    format: "openapi" in doc ? "openapi3" : "swagger" in doc ? "swagger2" : "unknown",
    title: str(info.title, 200) || "Untitled API",
    version: str(info.version, 40),
    description: str(info.description, 1200),
    servers,
    securitySchemes,
    endpoints,
    schemas,
  };
}

/** Shape of a JSON value: keys and types only (never values; PII-safe). */
export function describeShape(value: unknown, depth = 0): string {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (value.length === 0) return "array (empty)";
    return `array of ${value.length}${depth < 3 ? ` × ${describeShape(value[0], depth)}` : ""}`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).slice(0, 25);
    if (depth >= 2) return `object {${keys.join(", ")}}`;
    return `object { ${keys.map((k) => `${k}: ${describeShape((value as Record<string, unknown>)[k], depth + 1)}`).join("; ")} }`;
  }
  return typeof value;
}

/** GET endpoints we may sample: no path params, no required query, no body. */
export function sampleableEndpoints(inv: ApiInventory, max: number): EndpointInfo[] {
  return inv.endpoints.filter((e) => e.method === "GET" && e.pathParams.length === 0 && e.requiredQuery.length === 0 && !e.hasBody && !/\{/.test(e.path)).slice(0, max);
}

export interface SampleResult {
  path: string;
  status: number | null;
  shape: string | null;
  error: string | null;
}

export function renderFindings(input: {
  connectorName: string;
  baseUrl: string;
  probedAt: string;
  specLocation: string | null;
  inventory: ApiInventory | null;
  rawSpecExcerpt: string | null;
  samples: SampleResult[];
  notes: string[];
}): string {
  const { inventory: inv } = input;
  const lines: string[] = [
    `# ${input.connectorName}: connected-system findings`,
    "",
    `Base URL: ${input.baseUrl}`,
    `Probed: ${input.probedAt} (read-only GET/HEAD requests)`,
    `API description: ${input.specLocation ?? "not found"}`,
    "",
  ];
  if (inv) {
    lines.push(`## ${inv.title}${inv.version ? ` (version ${inv.version})` : ""}`, "");
    if (inv.description) lines.push(inv.description, "");
    if (inv.servers.length) lines.push(`Servers: ${inv.servers.join(", ")}`);
    if (inv.securitySchemes.length) lines.push(`Authentication schemes: ${inv.securitySchemes.join(", ")}`);
    lines.push("", `## Endpoints (${inv.endpoints.length})`, "");
    const byTag = new Map<string, EndpointInfo[]>();
    for (const e of inv.endpoints) {
      const tag = e.tags[0] ?? "General";
      byTag.set(tag, [...(byTag.get(tag) ?? []), e]);
    }
    for (const [tag, eps] of byTag) {
      lines.push(`### ${tag}`);
      for (const e of eps) lines.push(`- ${e.method} ${e.path}${e.summary ? ` — ${e.summary}` : ""}`);
      lines.push("");
    }
    if (inv.schemas.length) {
      lines.push(`## Data objects (${inv.schemas.length})`, "");
      for (const s of inv.schemas) lines.push(`- ${s.name}: ${s.fields.join(", ") || "(no declared fields)"}`);
      lines.push("");
    }
  } else if (input.rawSpecExcerpt) {
    lines.push("## API description (raw excerpt)", "", input.rawSpecExcerpt, "");
  }
  if (input.samples.length) {
    lines.push("## Sampled read-only responses (shapes only, no values)", "");
    for (const s of input.samples) lines.push(`- GET ${s.path}: ${s.status ?? "no response"}${s.shape ? ` → ${s.shape}` : ""}${s.error ? ` (${s.error})` : ""}`);
    lines.push("");
  }
  if (input.notes.length) lines.push("## Notes", "", ...input.notes.map((n) => `- ${n}`), "");
  return lines.join("\n");
}
