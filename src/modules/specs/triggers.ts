import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "specs" raw SQL applied after `drizzle-kit push` (idempotent). Owner: SPECS.
 *
 * spec_versions guard (SPEC-07/08, PITFALLS G1):
 *  - body, content_hash, document_id, version_no, schema_version never change after insert;
 *  - a baselined version may only transition to superseded (and record superseded_at);
 *  - a superseded version never changes; no version row can be deleted.
 */
const versionGuardFunction: SqlStatement = {
  name: "fn kw_spec_version_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_spec_version_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'spec versions are permanent (delete blocked)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body
     OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'spec version content is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.state = 'superseded' THEN
    RAISE EXCEPTION 'superseded spec versions are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.state = 'baselined' THEN
    IF NEW.state <> 'superseded'
       OR NEW.baseline_no IS DISTINCT FROM OLD.baseline_no
       OR NEW.baselined_at IS DISTINCT FROM OLD.baselined_at
       OR NEW.baselined_by IS DISTINCT FROM OLD.baselined_by
       OR NEW.label IS DISTINCT FROM OLD.label
       OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.change_request_id IS DISTINCT FROM OLD.change_request_id THEN
      RAISE EXCEPTION 'baselined spec versions are immutable (only baselined -> superseded is allowed)' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

const versionGuardTrigger: SqlStatement = {
  name: "trigger spec_versions guard",
  sql: `DROP TRIGGER IF EXISTS kw_spec_version_guard ON "public"."spec_versions";
CREATE TRIGGER kw_spec_version_guard BEFORE UPDATE OR DELETE ON "public"."spec_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_spec_version_guard();`,
};

/** One open (in_progress / submitted / rejected) change request per document owns the draft. */
const oneActiveCr: SqlStatement = {
  name: "index spec_change_requests one active",
  sql: `CREATE UNIQUE INDEX IF NOT EXISTS spec_change_requests_one_active_uq
  ON "public"."spec_change_requests" (document_id)
  WHERE status IN ('in_progress', 'submitted', 'rejected');`,
};

export const sqlStatements: SqlStatement[] = [
  versionGuardFunction,
  versionGuardTrigger,
  appendOnlyTrigger("spec_baselines"),
  appendOnlyTrigger("spec_req_keys"),
  appendOnlyTrigger("spec_project_req_keys"),
  appendOnlyTrigger("spec_drift_events"),
  oneActiveCr,
];
