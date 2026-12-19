/**
 * Module "connectors" — owner: ENGINE.
 * Read-only connections to a client's system (ENG-04, AIP-05): base URL + optional OpenAPI
 * location + a vaulted credential scoped to one project. Every outbound request goes
 * through the SSRF-safe fetcher and is logged here and in the audit log.
 */
import { index, integer, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import { vaultSecrets } from "../vault/schema";

export const connectorAuthEnum = pgEnum("connector_auth", ["none", "bearer", "header", "query"]);
export const connectorStatusEnum = pgEnum("connector_status", ["active", "disabled"]);
export const probeStatusEnum = pgEnum("connector_probe_status", ["queued", "running", "succeeded", "failed"]);

export const connectors = pgTable(
  "connectors",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** https://api.client.example/v1 — https only, public addresses only. */
    baseUrl: text("base_url").notNull(),
    /** Optional OpenAPI document path or absolute URL on the same host. */
    specPath: text("spec_path"),
    authType: connectorAuthEnum("auth_type").notNull().default("none"),
    /** Header or query-parameter name for header/query auth. */
    authName: text("auth_name"),
    secretId: uuid("secret_id").references(() => vaultSecrets.id, { onDelete: "set null" }),
    /** Extra hosts on top of the base URL host that requests may reach. */
    allowedHosts: text("allowed_hosts").array().notNull().default([]),
    /** Read-only by default: GET/HEAD only. */
    allowedMethods: text("allowed_methods").array().notNull().default(["GET", "HEAD"]),
    /** Max outbound requests per probe. */
    callBudget: integer("call_budget").notNull().default(12),
    status: connectorStatusEnum("status").notNull().default("active"),
    lastProbeAt: tstz("last_probe_at"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [index("connectors_project_idx").on(t.projectId)],
);

export const connectorProbes = pgTable(
  "connector_probes",
  {
    id: pk(),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => connectors.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id"),
    requestedBy: uuid("requested_by").references(() => employees.id, { onDelete: "set null" }),
    status: probeStatusEnum("status").notNull().default("queued"),
    endpointsFound: integer("endpoints_found").notNull().default(0),
    callsMade: integer("calls_made").notNull().default(0),
    sourceId: uuid("source_id"),
    error: text("error"),
    finishedAt: tstz("finished_at"),
    ...timestamps(),
  },
  (t) => [index("connector_probes_connector_idx").on(t.connectorId, t.createdAt)],
);

/** Append-only log of every outbound request (no bodies, no credentials). */
export const connectorCalls = pgTable(
  "connector_calls",
  {
    id: pk(),
    probeId: uuid("probe_id")
      .notNull()
      .references(() => connectorProbes.id, { onDelete: "cascade" }),
    connectorId: uuid("connector_id").notNull(),
    method: text("method").notNull(),
    host: text("host").notNull(),
    path: text("path").notNull(),
    status: integer("status"),
    bytes: integer("bytes"),
    durationMs: integer("duration_ms"),
    outcome: text("outcome").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("connector_calls_probe_idx").on(t.probeId)],
);

export type ConnectorRow = typeof connectors.$inferSelect;
export type ProbeRow = typeof connectorProbes.$inferSelect;
