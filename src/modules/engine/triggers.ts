import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Run events are an append-only, ordered log (SSE replay via Last-Event-ID depends on it).
 * At most one in-flight assistant reply per project chat. Owner: ENGINE.
 */
export const sqlStatements: SqlStatement[] = [
  appendOnlyTrigger("engine_run_events"),
  {
    name: "engine_chat one streaming reply per project",
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS engine_chat_one_streaming_uq ON engine_chat_messages (project_id) WHERE status = 'streaming';`,
  },
];
