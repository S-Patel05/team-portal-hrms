-- Raw SQL from src/platform/db/sql-registry.ts (functions + triggers). Generated; do not edit by hand.
-- fn kw_prevent_mutation
CREATE OR REPLACE FUNCTION kw_prevent_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only (% blocked)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- fn kw_prevent_mutation_when_locked
CREATE OR REPLACE FUNCTION kw_prevent_mutation_when_locked() RETURNS trigger AS $$
DECLARE col text := TG_ARGV[0];
DECLARE locked boolean;
BEGIN
  EXECUTE format('SELECT ($1).%I IS NOT NULL', col) INTO locked USING OLD;
  IF locked THEN
    RAISE EXCEPTION 'row in % is immutable once % is set (% blocked)', TG_TABLE_NAME, col, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- append-only public.audit_log
DROP TRIGGER IF EXISTS kw_append_only ON "public"."audit_log";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."audit_log"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.attendance_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."attendance_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."attendance_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- fn kw_attendance_session_guard
CREATE OR REPLACE FUNCTION kw_attendance_session_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance sessions are never deleted (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.work_date IS DISTINCT FROM OLD.work_date
     OR NEW.clock_in_at IS DISTINCT FROM OLD.clock_in_at
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id THEN
    RAISE EXCEPTION 'attendance session facts are immutable (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.clock_out_at IS NOT NULL AND NEW.clock_out_at IS DISTINCT FROM OLD.clock_out_at THEN
    RAISE EXCEPTION 'attendance clock-out is immutable once recorded (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'superseded' AND NEW.status IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'a superseded attendance session cannot be reopened'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('closed', 'incomplete') AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'a closed attendance session cannot be reopened'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- trigger attendance_sessions guard
DROP TRIGGER IF EXISTS kw_attendance_session_guard ON "public"."attendance_sessions";
CREATE TRIGGER kw_attendance_session_guard BEFORE UPDATE OR DELETE ON "public"."attendance_sessions"
  FOR EACH ROW EXECUTE FUNCTION kw_attendance_session_guard();
--> statement-breakpoint
-- immutable-when public.attendance_breaks.ended_at
DROP TRIGGER IF EXISTS kw_immutable_ended_at ON "public"."attendance_breaks";
CREATE TRIGGER kw_immutable_ended_at BEFORE UPDATE OR DELETE ON "public"."attendance_breaks"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('ended_at');
--> statement-breakpoint
-- append-only public.presence_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."presence_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."presence_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.action_item_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."action_item_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."action_item_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- immutable-when public.eod_reports.reviewed_at
DROP TRIGGER IF EXISTS kw_immutable_reviewed_at ON "public"."eod_reports";
CREATE TRIGGER kw_immutable_reviewed_at BEFORE UPDATE OR DELETE ON "public"."eod_reports"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('reviewed_at');
--> statement-breakpoint
-- append-only public.leave_ledger
DROP TRIGGER IF EXISTS kw_append_only ON "public"."leave_ledger";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."leave_ledger"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- leave_requests valid range
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_range_chk') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_range_chk CHECK (end_date >= start_date AND units > 0);
  END IF;
END $$;
--> statement-breakpoint
-- leave_ledger nonzero units
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_ledger_nonzero_chk') THEN
    ALTER TABLE leave_ledger ADD CONSTRAINT leave_ledger_nonzero_chk CHECK (units <> 0);
  END IF;
END $$;
--> statement-breakpoint
-- fn kw_payroll_item_guard
CREATE OR REPLACE FUNCTION kw_payroll_item_guard() RETURNS trigger AS $$
DECLARE run_status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_items' THEN
    SELECT status::text INTO run_status FROM payroll_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  ELSE
    SELECT r.status::text INTO run_status FROM payroll_items i JOIN payroll_runs r ON r.id = i.run_id
      WHERE i.id = COALESCE(NEW.item_id, OLD.item_id);
  END IF;
  IF run_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'payroll run is % — items are frozen (% on % blocked)', run_status, TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- fn kw_payroll_evidence_guard
CREATE OR REPLACE FUNCTION kw_payroll_evidence_guard() RETURNS trigger AS $$
DECLARE
  mutable text[] := string_to_array(TG_ARGV[0], ',');
  col text;
  old_j jsonb;
  new_j jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are evidence and can never be deleted', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  old_j := to_jsonb(OLD);
  new_j := to_jsonb(NEW);
  IF old_j ? 'locked_at' AND (old_j->>'locked_at') IS NOT NULL THEN
    RAISE EXCEPTION '% row is locked after reconciliation (UPDATE blocked)', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  IF (old_j - mutable) IS DISTINCT FROM (new_j - mutable) THEN
    RAISE EXCEPTION 'only % may change on % (UPDATE blocked)', TG_ARGV[0], TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  FOREACH col IN ARRAY mutable LOOP
    IF (old_j->>col) IS NOT NULL AND (old_j->col) IS DISTINCT FROM (new_j->col) THEN
      RAISE EXCEPTION '%.% is set once and cannot change', TG_TABLE_NAME, col USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- fn kw_salary_slip_guard
CREATE OR REPLACE FUNCTION kw_salary_slip_guard() RETURNS trigger AS $$
DECLARE
  render_cols text[] := ARRAY['pdf_file_id','pdf_sha256','rendered_at','render_error','render_attempts','notified_at'];
  old_j jsonb;
  new_j jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'salary slips can never be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  old_j := to_jsonb(OLD);
  new_j := to_jsonb(NEW);
  IF (old_j - render_cols) IS DISTINCT FROM (new_j - render_cols) THEN
    RAISE EXCEPTION 'salary slips are immutable (UPDATE blocked)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.pdf_file_id IS NOT NULL AND (
       NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id OR NEW.pdf_sha256 IS DISTINCT FROM OLD.pdf_sha256
       OR NEW.rendered_at IS DISTINCT FROM OLD.rendered_at) THEN
    RAISE EXCEPTION 'a rendered salary slip PDF can never be replaced' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.notified_at IS NOT NULL AND NEW.notified_at IS DISTINCT FROM OLD.notified_at THEN
    RAISE EXCEPTION 'salary_slips.notified_at is set once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- fn kw_payroll_run_guard
CREATE OR REPLACE FUNCTION kw_payroll_run_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status::text <> 'draft' THEN
    RAISE EXCEPTION 'payroll run is % and cannot be deleted', OLD.status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- append-only public.compensation_records
DROP TRIGGER IF EXISTS kw_append_only ON "public"."compensation_records";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."compensation_records"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.compensation_lines
DROP TRIGGER IF EXISTS kw_append_only ON "public"."compensation_lines";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."compensation_lines"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.payroll_reconciliations
DROP TRIGGER IF EXISTS kw_append_only ON "public"."payroll_reconciliations";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."payroll_reconciliations"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- kw_payroll_item_guard on payroll_items
DROP TRIGGER IF EXISTS kw_payroll_item_guard ON "public"."payroll_items";
CREATE TRIGGER kw_payroll_item_guard BEFORE INSERT OR UPDATE OR DELETE ON "public"."payroll_items" FOR EACH ROW EXECUTE FUNCTION kw_payroll_item_guard();
--> statement-breakpoint
-- kw_payroll_item_guard on payroll_item_lines
DROP TRIGGER IF EXISTS kw_payroll_item_guard ON "public"."payroll_item_lines";
CREATE TRIGGER kw_payroll_item_guard BEFORE INSERT OR UPDATE OR DELETE ON "public"."payroll_item_lines" FOR EACH ROW EXECUTE FUNCTION kw_payroll_item_guard();
--> statement-breakpoint
-- kw_evidence_guard on remittances
DROP TRIGGER IF EXISTS kw_evidence_guard ON "public"."remittances";
CREATE TRIGGER kw_evidence_guard BEFORE UPDATE OR DELETE ON "public"."remittances" FOR EACH ROW EXECUTE FUNCTION kw_payroll_evidence_guard('locked_at,voided_at,voided_by,void_reason');
--> statement-breakpoint
-- kw_evidence_guard on disbursements
DROP TRIGGER IF EXISTS kw_evidence_guard ON "public"."disbursements";
CREATE TRIGGER kw_evidence_guard BEFORE UPDATE OR DELETE ON "public"."disbursements" FOR EACH ROW EXECUTE FUNCTION kw_payroll_evidence_guard('locked_at,voided_at,voided_by,void_reason');
--> statement-breakpoint
-- kw_evidence_guard on disbursement_acks
DROP TRIGGER IF EXISTS kw_evidence_guard ON "public"."disbursement_acks";
CREATE TRIGGER kw_evidence_guard BEFORE UPDATE OR DELETE ON "public"."disbursement_acks" FOR EACH ROW EXECUTE FUNCTION kw_payroll_evidence_guard('resolved_at,resolved_by,resolution');
--> statement-breakpoint
-- kw_salary_slip_guard on salary_slips
DROP TRIGGER IF EXISTS kw_salary_slip_guard ON "public"."salary_slips";
CREATE TRIGGER kw_salary_slip_guard BEFORE UPDATE OR DELETE ON "public"."salary_slips" FOR EACH ROW EXECUTE FUNCTION kw_salary_slip_guard();
--> statement-breakpoint
-- kw_payroll_run_guard on payroll_runs
DROP TRIGGER IF EXISTS kw_payroll_run_guard ON "public"."payroll_runs";
CREATE TRIGGER kw_payroll_run_guard BEFORE DELETE ON "public"."payroll_runs" FOR EACH ROW EXECUTE FUNCTION kw_payroll_run_guard();
--> statement-breakpoint
-- immutable-when public.vault_secret_versions.revoked_at
DROP TRIGGER IF EXISTS kw_immutable_revoked_at ON "public"."vault_secret_versions";
CREATE TRIGGER kw_immutable_revoked_at BEFORE UPDATE OR DELETE ON "public"."vault_secret_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('revoked_at');
--> statement-breakpoint
-- vault one active key per AI provider
CREATE UNIQUE INDEX IF NOT EXISTS vault_one_active_provider_key ON vault_secrets (provider) WHERE kind = 'ai_provider' AND status = 'active';
--> statement-breakpoint
-- vault_secret_versions write-once ciphertext
CREATE OR REPLACE FUNCTION kw_vault_version_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.envelope IS DISTINCT FROM OLD.envelope OR NEW.secret_id <> OLD.secret_id OR NEW.version <> OLD.version THEN
    RAISE EXCEPTION 'vault secret versions are write-once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS kw_vault_version_guard ON "public"."vault_secret_versions";
CREATE TRIGGER kw_vault_version_guard BEFORE UPDATE ON "public"."vault_secret_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_vault_version_guard();
--> statement-breakpoint
-- append-only public.ai_usage_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."ai_usage_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."ai_usage_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.engine_run_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."engine_run_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."engine_run_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- engine_chat one streaming reply per project
CREATE UNIQUE INDEX IF NOT EXISTS engine_chat_one_streaming_uq ON engine_chat_messages (project_id) WHERE status = 'streaming';
--> statement-breakpoint
-- append-only public.connector_calls
DROP TRIGGER IF EXISTS kw_append_only ON "public"."connector_calls";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."connector_calls"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- fn kw_spec_version_guard
CREATE OR REPLACE FUNCTION kw_spec_version_guard() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- trigger spec_versions guard
DROP TRIGGER IF EXISTS kw_spec_version_guard ON "public"."spec_versions";
CREATE TRIGGER kw_spec_version_guard BEFORE UPDATE OR DELETE ON "public"."spec_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_spec_version_guard();
--> statement-breakpoint
-- append-only public.spec_baselines
DROP TRIGGER IF EXISTS kw_append_only ON "public"."spec_baselines";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."spec_baselines"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.spec_req_keys
DROP TRIGGER IF EXISTS kw_append_only ON "public"."spec_req_keys";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."spec_req_keys"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.spec_drift_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."spec_drift_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."spec_drift_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- index spec_change_requests one active
CREATE UNIQUE INDEX IF NOT EXISTS spec_change_requests_one_active_uq
  ON "public"."spec_change_requests" (document_id)
  WHERE status IN ('in_progress', 'submitted', 'rejected');
--> statement-breakpoint
-- append-only public.gen_understandings
DROP TRIGGER IF EXISTS kw_append_only ON "public"."gen_understandings";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."gen_understandings"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.gen_scores
DROP TRIGGER IF EXISTS kw_append_only ON "public"."gen_scores";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."gen_scores"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.gen_blueprints
DROP TRIGGER IF EXISTS kw_append_only ON "public"."gen_blueprints";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."gen_blueprints"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.proposal_narrative_versions
DROP TRIGGER IF EXISTS kw_append_only ON "public"."proposal_narrative_versions";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."proposal_narrative_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.proposal_events
DROP TRIGGER IF EXISTS kw_append_only ON "public"."proposal_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."proposal_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only pricing.price_events
DROP TRIGGER IF EXISTS kw_append_only ON "pricing"."price_events";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "pricing"."price_events"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- immutable-when public.export_artifacts.finished_at
DROP TRIGGER IF EXISTS kw_immutable_finished_at ON "public"."export_artifacts";
CREATE TRIGGER kw_immutable_finished_at BEFORE UPDATE OR DELETE ON "public"."export_artifacts"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('finished_at');
--> statement-breakpoint
-- immutable-when public.brand_kits.published_at
DROP TRIGGER IF EXISTS kw_immutable_published_at ON "public"."brand_kits";
CREATE TRIGGER kw_immutable_published_at BEFORE UPDATE OR DELETE ON "public"."brand_kits"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('published_at');
--> statement-breakpoint
-- fn kw_share_link_guard
CREATE OR REPLACE FUNCTION kw_share_link_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'share links are permanent records (delete blocked); revoke instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.version_id IS DISTINCT FROM OLD.version_id
     OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.audience IS DISTINCT FROM OLD.audience
     OR NEW.kit_id IS DISTINCT FROM OLD.kit_id
     OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
     OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'share link pins are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'a revoked share link cannot be restored' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- share_links guard trigger
DROP TRIGGER IF EXISTS kw_share_link_guard ON "public"."share_links";
CREATE TRIGGER kw_share_link_guard BEFORE UPDATE OR DELETE ON "public"."share_links"
  FOR EACH ROW EXECUTE FUNCTION kw_share_link_guard();
--> statement-breakpoint
-- append-only public.share_acknowledgements
DROP TRIGGER IF EXISTS kw_append_only ON "public"."share_acknowledgements";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."share_acknowledgements"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- append-only public.share_views
DROP TRIGGER IF EXISTS kw_append_only ON "public"."share_views";
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON "public"."share_views"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();
--> statement-breakpoint
-- immutable-when public.demos.finished_at
DROP TRIGGER IF EXISTS kw_immutable_finished_at ON "public"."demos";
CREATE TRIGGER kw_immutable_finished_at BEFORE UPDATE OR DELETE ON "public"."demos"
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('finished_at');
