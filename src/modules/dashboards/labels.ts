import { describeAction } from "@/modules/audit-ui/labels";

/** CLIENT-SAFE. Plain-English phrasing for audit actions on the dashboard. */
const VERBS: Record<string, string> = {
  read: "viewed",
  view: "viewed",
  list: "listed",
  create: "created",
  add: "added",
  update: "updated",
  edit: "edited",
  delete: "deleted",
  remove: "removed",
  submit: "submitted",
  approve: "approved",
  reject: "rejected",
  withdraw: "withdrew",
  publish: "published",
  close: "closed",
  reveal: "revealed",
  decrypt: "decrypted",
  export: "exported",
  download: "downloaded",
  upload: "uploaded",
  record: "recorded",
  void: "voided",
  reconcile: "reconciled",
  baseline: "baselined",
  start: "started",
  stop: "stopped",
  grant: "granted",
  revoke: "revoked",
  sign: "signed",
  url: "opened a link to",
};

/**
 * Known actions use the audit viewer's own phrasing; others become "verb + subject", so
 * `payroll.evidence.read` reads "viewed payroll evidence" instead of the raw key.
 */
export function humanizeAction(action: string): string {
  const known = describeAction(action);
  // The audit viewer's generic "worked on a …" fallback reads worse than verb + subject here.
  if (known !== action && !known.startsWith("worked on ")) return known;
  const parts = action.split(".").filter(Boolean);
  if (parts.length < 2) return action.replace(/[_-]/g, " ");
  const verb = VERBS[parts[parts.length - 1]];
  const subject = parts
    .slice(0, -1)
    .join(" ")
    .replace(/[_-]/g, " ")
    .replace(/\b(\w+) \1\b/g, "$1");
  return verb ? `${verb} ${subject}` : `${subject}: ${parts[parts.length - 1].replace(/[_-]/g, " ")}`;
}
