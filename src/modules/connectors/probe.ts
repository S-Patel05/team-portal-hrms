import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { systemActor } from "@/platform/authz/system";
import { publish } from "@/platform/realtime/publish";
import { engineSources } from "@/modules/engine/schema";
import { projectChannel } from "@/modules/engine/runs";
import { UserFacingError } from "@/modules/engine/runner";
import { readSource, saveDigest } from "@/modules/engine/kinds/source-digest";
import { extractText } from "@/modules/engine/extract";
import type { RunKind, StepContext } from "@/modules/engine/kinds/registry";
import { withSecret, type SecretHandle } from "@/modules/vault/broker";
import { connectorCalls, connectorProbes, connectors, type ConnectorRow } from "./schema";
import { SafeFetchError, safeFetch, type Resolver } from "./safe-fetch";
import { describeShape, looksLikeOpenApi, renderFindings, sampleableEndpoints, summarizeOpenApi, type ApiInventory, type SampleResult } from "./openapi";

/**
 * Connected-system probe (ENG-04, AIP-05). Runs only in the worker. The credential is
 * opened through the vault broker (audited, project-scoped), injected into request
 * headers here, and never written to findings, logs, events or prompts: findings hold
 * endpoint inventories and response SHAPES only, and are value-scrubbed against the
 * secret. The findings become a project source that the quarantined reader digests.
 */

const SPEC_CANDIDATES = ["openapi.json", "swagger.json", "v3/api-docs", "openapi.yaml", "swagger/v1/swagger.json", ".well-known/openapi.json", "api-docs"];
const MAX_SAMPLES = 5;

let resolverOverride: Resolver | undefined;
let transportOverride: Parameters<typeof safeFetch>[0]["transport"];
/** Tests only. */
export function setProbeNetworkForTests(opts: { resolver?: Resolver; transport?: Parameters<typeof safeFetch>[0]["transport"] }) {
  resolverOverride = opts.resolver;
  transportOverride = opts.transport;
}

function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const b = base.endsWith("/") ? base : `${base}/`;
  return new URL(path.replace(/^\//, ""), b).toString();
}

interface ProbeEnv {
  connector: ConnectorRow;
  probeId: string;
  runId: string;
  projectId: string;
  handle: SecretHandle | null;
  callsLeft: number;
  calls: number;
}

function authFor(env: ProbeEnv, url: string): { url: string; headers: Record<string, string> } {
  const { connector, handle } = env;
  if (!handle || connector.authType === "none") return { url, headers: {} };
  return handle.use((value) => {
    if (connector.authType === "bearer") return { url, headers: { authorization: `Bearer ${value}` } };
    if (connector.authType === "header") return { url, headers: { [(connector.authName || "x-api-key").toLowerCase()]: value } };
    const u = new URL(url);
    u.searchParams.set(connector.authName || "api_key", value);
    return { url: u.toString(), headers: {} };
  });
}

async function call(env: ProbeEnv, url: string): Promise<{ status: number; body: string; contentType: string } | { error: string; status: number | null }> {
  if (env.callsLeft <= 0) return { error: "Call budget used up", status: null };
  env.callsLeft -= 1;
  env.calls += 1;
  const { connector } = env;
  const parsed = new URL(url);
  const host = parsed.hostname;
  const path = parsed.pathname.slice(0, 300); // never log query strings (query auth)
  const started = Date.now();
  const policy = { allowedHosts: [new URL(connector.baseUrl).hostname, ...connector.allowedHosts], allowedMethods: connector.allowedMethods };
  let status: number | null = null;
  let bytes: number | null = null;
  let outcome = "ok";
  let result: { status: number; body: string; contentType: string } | { error: string; status: number | null };
  try {
    const authed = authFor(env, url);
    const res = await safeFetch({ url: authed.url, method: "GET", headers: authed.headers, policy, resolver: resolverOverride, transport: transportOverride });
    status = res.status;
    bytes = res.body.length;
    const body = res.body.toString("utf8");
    result = { status: res.status, body: env.handle ? env.handle.scrub(body) : body, contentType: res.contentType };
    if (res.status >= 400) outcome = "http_error";
  } catch (err) {
    outcome = err instanceof SafeFetchError ? err.code : "error";
    result = { error: err instanceof SafeFetchError ? err.message : "Request failed", status: null };
  }
  await db.insert(connectorCalls).values({
    probeId: env.probeId,
    connectorId: connector.id,
    method: "GET",
    host,
    path,
    status,
    bytes,
    durationMs: Date.now() - started,
    outcome,
  });
  await audit(
    systemActor(),
    "connector.request",
    { type: "connector", id: connector.id },
    { method: "GET", host, path, status, outcome, runId: env.runId, projectId: env.projectId, credential: env.handle ? "vaulted" : "none" },
    { sensitive: true, outcome: outcome === "ok" || outcome === "http_error" ? "success" : "failure" },
  );
  return result;
}

async function discover(ctx: StepContext): Promise<Record<string, unknown>> {
  const connectorId = String(ctx.run.input.connectorId);
  const probeId = String(ctx.run.input.probeId);
  const [connector] = await db.select().from(connectors).where(eq(connectors.id, connectorId));
  // The connector must belong to the run's project (ids come from the server-side run record).
  if (!connector || connector.projectId !== ctx.project.id) throw new UserFacingError("Connector not found in this project.");
  if (connector.status !== "active") throw new UserFacingError("This connector is disabled.");
  await db.update(connectorProbes).set({ status: "running" }).where(eq(connectorProbes.id, probeId));
  await publish(db, projectChannel(ctx.project.id), { type: "connectors.changed" });

  const work = async (handle: SecretHandle | null) => {
    const env: ProbeEnv = { connector, probeId, runId: ctx.run.id, projectId: ctx.project.id, handle, callsLeft: connector.callBudget, calls: 0 };
    const notes: string[] = [];
    let inventory: ApiInventory | null = null;
    let specLocation: string | null = null;
    let rawSpecExcerpt: string | null = null;

    const origin = new URL(connector.baseUrl).origin;
    const candidates = [
      ...(connector.specPath ? [joinUrl(connector.baseUrl, connector.specPath)] : []),
      ...SPEC_CANDIDATES.map((c) => joinUrl(connector.baseUrl, c)),
      ...SPEC_CANDIDATES.slice(0, 3).map((c) => joinUrl(origin, c)),
    ].filter((v, i, a) => a.indexOf(v) === i);

    for (const url of candidates) {
      if (ctx.signal.aborted || env.callsLeft <= 1) break;
      await ctx.note(`Looking for an API description at ${new URL(url).pathname}`);
      const res = await call(env, url);
      if ("error" in res || res.status >= 400) continue;
      if (/json/i.test(res.contentType) || res.body.trimStart().startsWith("{")) {
        try {
          const doc = JSON.parse(res.body) as unknown;
          if (looksLikeOpenApi(doc)) {
            inventory = summarizeOpenApi(doc);
            specLocation = new URL(url).pathname;
            break;
          }
        } catch {
          /* not JSON */
        }
      } else if (/^\s*(openapi|swagger)\s*:/m.test(res.body)) {
        specLocation = new URL(url).pathname;
        rawSpecExcerpt = res.body.slice(0, 60_000);
        notes.push("The API description is YAML; it is included as a raw excerpt.");
        break;
      }
    }

    const samples: SampleResult[] = [];
    const targets = inventory ? sampleableEndpoints(inventory, MAX_SAMPLES).map((e) => e.path) : ["" /* base URL */];
    for (const p of targets) {
      if (ctx.signal.aborted || env.callsLeft <= 0) break;
      const url = joinUrl(connector.baseUrl, p);
      await ctx.note(`Sampling GET ${new URL(url).pathname}`);
      const res = await call(env, url);
      if ("error" in res) {
        samples.push({ path: new URL(url).pathname, status: res.status, shape: null, error: res.error });
        continue;
      }
      let shape: string | null = null;
      try {
        shape = describeShape(JSON.parse(res.body));
      } catch {
        shape = res.contentType ? `${res.contentType.split(";")[0]} (${res.body.length} bytes)` : null;
      }
      samples.push({ path: new URL(url).pathname, status: res.status, shape, error: null });
    }
    if (!inventory && !rawSpecExcerpt) notes.push("No OpenAPI/Swagger description was found at the usual locations. Ask the client for their API documentation or set the spec path on the connector.");
    if (env.callsLeft <= 0) notes.push(`Stopped after the connector’s budget of ${connector.callBudget} requests.`);

    let findings = renderFindings({
      connectorName: connector.name,
      baseUrl: connector.baseUrl,
      probedAt: new Date().toISOString(),
      specLocation,
      inventory,
      rawSpecExcerpt,
      samples,
      notes,
    });
    if (handle) findings = handle.scrub(findings);
    return { findings, calls: env.calls, endpoints: inventory?.endpoints.length ?? 0 };
  };

  const useCredential = connector.authType !== "none" && connector.secretId;
  const { findings, calls, endpoints } = useCredential
    ? await withSecret(connector.secretId!, { purpose: "connector.probe", kind: "client_system", projectId: ctx.project.id, runId: ctx.run.id }, (h) => work(h))
    : await work(null);

  const ex = await extractText(Buffer.from(findings, "utf8"), "text/markdown", "findings.md");
  const [source] = await db
    .insert(engineSources)
    .values({
      projectId: ctx.project.id,
      kind: "connector",
      title: `${connector.name}: API findings (${new Date().toISOString().slice(0, 10)})`,
      contentType: "text/markdown",
      sizeBytes: Buffer.byteLength(findings, "utf8"),
      connectorId: connector.id,
      status: "processing",
      extractedText: ex.text,
      extraction: { ...ex.meta, method: "connector-findings" },
      addedBy: ctx.run.requestedBy,
    })
    .returning();
  await db
    .update(connectorProbes)
    .set({ endpointsFound: endpoints, callsMade: calls, sourceId: source.id })
    .where(eq(connectorProbes.id, probeId));
  await db.update(connectors).set({ lastProbeAt: new Date() }).where(eq(connectors.id, connector.id));
  await publish(db, projectChannel(ctx.project.id), { type: "sources.changed" });
  return { sourceId: source.id, endpoints, calls };
}

export const connectorProbeKind: RunKind = {
  kind: "connector_probe",
  label: "Connected-system probe",
  async execute(stepKey, ctx) {
    if (stepKey === "discover") return discover(ctx);
    if (stepKey === "read") {
      const sourceId = String(ctx.outputs.discover?.sourceId ?? "");
      if (!sourceId) throw new UserFacingError("No findings to read.");
      const { digest, model } = await readSource(ctx, sourceId);
      await saveDigest(ctx.project.id, sourceId, digest, model);
      return { facts: digest.facts.length, suspicious: digest.suspiciousInstructions.length };
    }
    throw new Error(`Unknown step ${stepKey}`);
  },
  async onSucceeded(tx, run) {
    await tx.update(connectorProbes).set({ status: "succeeded", finishedAt: new Date() }).where(eq(connectorProbes.id, String(run.input.probeId)));
    await publish(tx, projectChannel(run.projectId), { type: "connectors.changed" });
  },
  async onStopped(tx, run, _status, message) {
    const probeId = String(run.input.probeId);
    const [probe] = await tx.select({ sourceId: connectorProbes.sourceId }).from(connectorProbes).where(eq(connectorProbes.id, probeId));
    await tx.update(connectorProbes).set({ status: "failed", error: message.slice(0, 400), finishedAt: new Date() }).where(eq(connectorProbes.id, probeId));
    if (probe?.sourceId) {
      await tx
        .update(engineSources)
        .set({ status: "ready", statusMessage: `Findings saved, but the AI digest is missing: ${message}`.slice(0, 400) })
        .where(eq(engineSources.id, probe.sourceId));
    }
    await publish(tx, projectChannel(run.projectId), { type: "connectors.changed" });
  },
};
