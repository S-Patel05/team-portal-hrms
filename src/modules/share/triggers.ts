import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "share" raw SQL (idempotent). Owner: EXPORTS.
 * - share_acknowledgements and share_views are append-only (DOC-05 evidence).
 * - The pinned parts of a share link (token hash, version, content hash, audience, kit and
 *   the frozen snapshot) can never change and links are never deleted; only the view
 *   counters and a one-way revocation may change.
 */
const shareLinkGuardFunction: SqlStatement = {
  name: "fn kw_share_link_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_share_link_guard() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;`,
};

export const sqlStatements: SqlStatement[] = [
  shareLinkGuardFunction,
  {
    name: "share_links guard trigger",
    sql: `DROP TRIGGER IF EXISTS kw_share_link_guard ON "public"."share_links";
CREATE TRIGGER kw_share_link_guard BEFORE UPDATE OR DELETE ON "public"."share_links"
  FOR EACH ROW EXECUTE FUNCTION kw_share_link_guard();`,
  },
  appendOnlyTrigger("share_acknowledgements"),
  appendOnlyTrigger("share_views"),
];
