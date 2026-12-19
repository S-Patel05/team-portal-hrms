import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/**
 * Seeds use fixed, realistic dates; run before those instants they would leave rows in the
 * future ("Updated in 2 hours", a future audit entry at the top of a newest-first log).
 * After seeding, every "something happened at" column is clamped to the seed time, and a
 * self-check reports any row still in the future. Append-only tables (audit log, ledgers)
 * cannot be updated: their seeds must write past instants themselves.
 */
export const HAPPENED_AT_COLUMNS = [
  "created_at",
  "updated_at",
  "occurred_at",
  "started_at",
  "completed_at",
  "decided_at",
  "submitted_at",
  "reviewed_at",
  "acknowledged_at",
  "sent_at",
  "published_at",
  "approved_at",
  "rendered_at",
  "finished_at",
] as const;

interface Column {
  schema: string;
  table: string;
  column: string;
}

async function happenedAtColumns(db: NodePgDatabase): Promise<Column[]> {
  const res = await db.execute<{ schema: string; table: string; column: string }>(sql`
    SELECT c.table_schema AS schema, c.table_name AS table, c.column_name AS column
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema IN ('public', 'pricing')
      AND c.data_type = 'timestamp with time zone'
      AND c.column_name = ANY(${sql.raw(`ARRAY[${HAPPENED_AT_COLUMNS.map((c) => `'${c}'`).join(",")}]`)})
    ORDER BY 1, 2, 3`);
  return res.rows;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Clamp future "happened at" values to the database clock. Returns columns that refused (append-only). */
export async function clampFutureTimestamps(db: NodePgDatabase): Promise<{ clamped: number; refused: string[] }> {
  const cols = await happenedAtColumns(db);
  let clamped = 0;
  const refused: string[] = [];
  for (const c of cols) {
    const target = `${ident(c.schema)}.${ident(c.table)}`;
    try {
      const res = await db.transaction(async (tx) =>
        tx.execute(sql`UPDATE ${sql.raw(target)} SET ${sql.raw(ident(c.column))} = now() WHERE ${sql.raw(ident(c.column))} > now() + interval '5 seconds'`),
      );
      clamped += res.rowCount ?? 0;
    } catch {
      refused.push(`${c.schema}.${c.table}.${c.column}`);
    }
  }
  return { clamped, refused };
}

/** Self-check: every "happened at" column with rows still later than the database clock (5 s tolerance). */
export async function futureTimestampReport(db: NodePgDatabase): Promise<string[]> {
  const out: string[] = [];
  for (const c of await happenedAtColumns(db)) {
    const res = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM ${sql.raw(`${ident(c.schema)}.${ident(c.table)}`)} WHERE ${sql.raw(ident(c.column))} > now() + interval '5 seconds'`,
    );
    const n = res.rows[0]?.n ?? 0;
    if (n > 0) out.push(`${c.schema}.${c.table}.${c.column}: ${n}`);
  }
  return out;
}
