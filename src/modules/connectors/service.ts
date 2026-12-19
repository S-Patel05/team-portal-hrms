import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { publish } from "@/platform/realtime/publish";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import { createRun, projectChannel } from "@/modules/engine/runs";
import { vaultSecrets } from "@/modules/vault/schema";
import { createClientCredential, revokeSecret, rotateClientCredential, toSecretView, type SecretView } from "@/modules/vault/service";
import { connectorCalls, connectorProbes, connectors } from "./schema";
import { SafeFetchError, checkUrl } from "./safe-fetch";

/**
 * Connected client systems (ENG-04, AIP-05). Managers register a base URL and an optional
 * credential; the credential is written to the vault (scoped to this project) and is
 * never readable again by anyone in the web app. Probes run in the worker.
 */

export type AuthType = "none" | "bearer" | "header" | "query";

export interface ConnectorView {
  id: string;
  name: string;
  baseUrl: string;
  host: string;
  specPath: string | null;
  authType: AuthType;
  authName: string | null;
  allowedHosts: string[];
  allowedMethods: string[];
  callBudget: number;
  status: "active" | "disabled";
  lastProbeAt: Date | null;
  credential: SecretView | null;
  createdByName: string | null;
  createdAt: Date;
  latestProbe: { id: string; status: string; endpointsFound: number; callsMade: number; error: string | null; createdAt: Date; runId: string | null; sourceId: string | null } | null;
}

function validateBaseUrl(raw: string, extraHosts: string[]): { baseUrl: string; host: string } {
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    checkUrl(trimmed, { allowedHosts: [url.hostname, ...extraHosts] });
    return { baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, host: url.hostname };
  } catch (err) {
    const message = err instanceof SafeFetchError ? err.message : "Enter a valid https:// base URL.";
    throw new DomainError(message, { baseUrl: [message] });
  }
}

function cleanHosts(hosts: string[] | undefined): string[] {
  const out = new Set<string>();
  for (const h of hosts ?? []) {
    const v = h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!v) continue;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) throw new DomainError(`“${h}” is not a valid host name.`, { allowedHosts: ["Use plain host names like api.example.com"] });
    out.add(v);
  }
  return [...out].slice(0, 10);
}

function cleanSpecPath(p?: string | null): string | null {
  const v = p?.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) {
    if (!v.startsWith("https://")) throw new DomainError("The spec URL must use https.", { specPath: ["Use https"] });
    return v.slice(0, 500);
  }
  if (!/^[\w\-./]+$/.test(v)) throw new DomainError("Use a plain path such as /openapi.json.", { specPath: ["Invalid path"] });
  return v.slice(0, 300);
}

export async function listConnectors(actor: Actor, projectId: string): Promise<ConnectorView[]> {
  await assertProjectAccess(actor, projectId, "contribute");
  const rows = await db
    .select({ c: connectors, createdByName: employees.displayName })
    .from(connectors)
    .leftJoin(employees, eq(employees.id, connectors.createdBy))
    .where(eq(connectors.projectId, projectId))
    .orderBy(desc(connectors.createdAt));
  if (rows.length === 0) return [];
  const secretIds = rows.map((r) => r.c.secretId).filter((x): x is string => Boolean(x));
  const secrets = secretIds.length ? await db.select().from(vaultSecrets).where(inArray(vaultSecrets.id, secretIds)) : [];
  const probes = await db
    .select()
    .from(connectorProbes)
    .where(inArray(connectorProbes.connectorId, rows.map((r) => r.c.id)))
    .orderBy(desc(connectorProbes.createdAt));
  return rows.map(({ c, createdByName }) => {
    const p = probes.find((x) => x.connectorId === c.id);
    const s = secrets.find((x) => x.id === c.secretId);
    return {
      id: c.id,
      name: c.name,
      baseUrl: c.baseUrl,
      host: new URL(c.baseUrl).hostname,
      specPath: c.specPath,
      authType: c.authType,
      authName: c.authName,
      allowedHosts: c.allowedHosts,
      allowedMethods: c.allowedMethods,
      callBudget: c.callBudget,
      status: c.status,
      lastProbeAt: c.lastProbeAt,
      credential: s ? toSecretView(s) : null,
      createdByName,
      createdAt: c.createdAt,
      latestProbe: p
        ? { id: p.id, status: p.status, endpointsFound: p.endpointsFound, callsMade: p.callsMade, error: p.error, createdAt: p.createdAt, runId: p.runId, sourceId: p.sourceId }
        : null,
    };
  });
}

export interface ConnectorInput {
  name: string;
  baseUrl: string;
  specPath?: string | null;
  authType: AuthType;
  authName?: string | null;
  credential?: string | null;
  allowedHosts?: string[];
  callBudget?: number;
}

export async function createConnector(actor: Actor, projectId: string, input: ConnectorInput) {
  await assertProjectAccess(actor, projectId, "manage");
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new DomainError("Name the connected system.", { name: ["Required"] });
  const allowedHosts = cleanHosts(input.allowedHosts);
  const { baseUrl, host } = validateBaseUrl(input.baseUrl, allowedHosts);
  const specPath = cleanSpecPath(input.specPath);
  if (specPath && /^https:\/\//.test(specPath)) {
    const specHost = new URL(specPath).hostname;
    if (specHost !== host && !allowedHosts.includes(specHost)) throw new DomainError("The spec URL must be on the base URL’s host or an allowed host.", { specPath: ["Different host"] });
  }
  if (input.authType !== "none" && !input.credential?.trim()) throw new DomainError("Paste the credential for this authentication type.", { credential: ["Required"] });
  if ((input.authType === "header" || input.authType === "query") && !/^[A-Za-z0-9_-]{1,60}$/.test(input.authName ?? "")) {
    throw new DomainError("Enter the header or query parameter name the API expects.", { authName: ["Required"] });
  }
  const callBudget = Math.min(Math.max(Math.round(input.callBudget ?? 12), 1), 40);
  return db.transaction(async (tx) => {
    let secretId: string | null = null;
    if (input.authType !== "none" && input.credential) {
      const secret = await createClientCredential(tx, actor, { projectId, system: host, label: `${name} credential`, value: input.credential });
      secretId = secret.id;
    }
    const [row] = await tx
      .insert(connectors)
      .values({
        projectId,
        name,
        baseUrl,
        specPath,
        authType: input.authType,
        authName: input.authType === "header" || input.authType === "query" ? input.authName! : null,
        secretId,
        allowedHosts,
        callBudget,
        createdBy: actor.employeeId,
      })
      .returning();
    await audit(actor, "connector.create", { type: "connector", id: row.id }, { projectId, host, authType: input.authType }, { tx, sensitive: true });
    await publish(tx, projectChannel(projectId), { type: "connectors.changed" });
    return row;
  });
}

async function loadConnector(actor: Actor, connectorId: string) {
  const [c] = await db.select().from(connectors).where(eq(connectors.id, connectorId)).limit(1);
  if (!c) throw new NotFoundError("Connector not found.");
  await assertProjectAccess(actor, c.projectId, "manage");
  return c;
}

export async function updateConnector(actor: Actor, connectorId: string, input: { name?: string; specPath?: string | null; allowedHosts?: string[]; callBudget?: number; status?: "active" | "disabled" }) {
  const c = await loadConnector(actor, connectorId);
  const patch: Partial<typeof connectors.$inferInsert> = {};
  if (input.name !== undefined) {
    const n = input.name.trim();
    if (!n) throw new DomainError("Name the connected system.", { name: ["Required"] });
    patch.name = n.slice(0, 120);
  }
  if (input.specPath !== undefined) patch.specPath = cleanSpecPath(input.specPath);
  if (input.allowedHosts !== undefined) patch.allowedHosts = cleanHosts(input.allowedHosts);
  if (input.callBudget !== undefined) patch.callBudget = Math.min(Math.max(Math.round(input.callBudget), 1), 40);
  if (input.status) patch.status = input.status;
  await db.transaction(async (tx) => {
    await tx.update(connectors).set(patch).where(eq(connectors.id, connectorId));
    await audit(actor, "connector.update", { type: "connector", id: connectorId }, { fields: Object.keys(patch), status: input.status }, { tx });
    await publish(tx, projectChannel(c.projectId), { type: "connectors.changed" });
  });
}

/** Replace (rotate) the connector's credential. Creates one if it had none. */
export async function setConnectorCredential(actor: Actor, connectorId: string, value: string) {
  const c = await loadConnector(actor, connectorId);
  if (c.authType === "none") throw new DomainError("This connector does not use a credential.");
  await db.transaction(async (tx) => {
    const [secret] = c.secretId ? await tx.select().from(vaultSecrets).where(eq(vaultSecrets.id, c.secretId)) : [];
    if (secret && secret.status === "active") {
      await rotateClientCredential(tx, actor, secret.id, c.projectId, value);
    } else {
      const created = await createClientCredential(tx, actor, { projectId: c.projectId, system: new URL(c.baseUrl).hostname, label: `${c.name} credential`, value });
      await tx.update(connectors).set({ secretId: created.id }).where(eq(connectors.id, c.id));
    }
    await publish(tx, projectChannel(c.projectId), { type: "connectors.changed" });
  });
}

export async function revokeConnectorCredential(actor: Actor, connectorId: string) {
  const c = await loadConnector(actor, connectorId);
  if (!c.secretId) throw new DomainError("This connector has no stored credential.");
  await revokeSecret(actor, c.secretId, { expectProjectId: c.projectId });
  await publish(db, projectChannel(c.projectId), { type: "connectors.changed" });
}

/** Queue a read-only probe in the worker; findings become a project source. */
export async function startProbe(actor: Actor, connectorId: string) {
  const c = await loadConnector(actor, connectorId);
  if (c.status !== "active") throw new DomainError("Enable this connector before probing it.");
  if (c.authType !== "none") {
    const [secret] = c.secretId ? await db.select({ status: vaultSecrets.status }).from(vaultSecrets).where(eq(vaultSecrets.id, c.secretId)) : [];
    if (!secret || secret.status !== "active") throw new DomainError("Store a credential for this connector first (the previous one was revoked).");
  }
  const [running] = await db
    .select({ id: connectorProbes.id })
    .from(connectorProbes)
    .where(and(eq(connectorProbes.connectorId, connectorId), inArray(connectorProbes.status, ["queued", "running"])))
    .limit(1);
  if (running) throw new DomainError("A probe of this system is already running.");
  return db.transaction(async (tx) => {
    const [probe] = await tx.insert(connectorProbes).values({ connectorId, projectId: c.projectId, requestedBy: actor.employeeId }).returning();
    const run = await createRun(tx, {
      projectId: c.projectId,
      kind: "connector_probe",
      title: `Probe ${c.name}`,
      requestedBy: actor.employeeId,
      input: { connectorId, probeId: probe.id },
      steps: [
        { key: "discover", label: "Discover the API (read-only requests)" },
        { key: "read", label: "Read findings with the quarantined reader", parents: ["discover"] },
      ],
    });
    await tx.update(connectorProbes).set({ runId: run.id }).where(eq(connectorProbes.id, probe.id));
    await audit(actor, "connector.probe.start", { type: "connector", id: connectorId }, { projectId: c.projectId, runId: run.id }, { tx, sensitive: true });
    await publish(tx, projectChannel(c.projectId), { type: "connectors.changed" });
    return { probeId: probe.id, runId: run.id };
  });
}

export async function listProbeCalls(actor: Actor, probeId: string) {
  const [probe] = await db.select().from(connectorProbes).where(eq(connectorProbes.id, probeId)).limit(1);
  if (!probe) throw new NotFoundError("Probe not found.");
  await assertProjectAccess(actor, probe.projectId, "manage");
  return db.select().from(connectorCalls).where(eq(connectorCalls.probeId, probeId)).orderBy(connectorCalls.createdAt);
}
