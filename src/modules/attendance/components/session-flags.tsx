import Link from "next/link";
import { StatusBadge } from "@/components/shell/status-badge";
import { fmtDuration } from "./format";

export interface FlagSource {
  status: "open" | "closed" | "incomplete" | "superseded";
  source?: string;
  flags: { lateMinutes?: number; earlyMinutes?: number; missingClockOut?: boolean; offDay?: boolean; offShift?: boolean };
  pendingCorrectionId?: string | null;
  correctionId?: string | null;
}

/**
 * State words for one session (DIRECTION.md §5.7): a drawn glyph plus the word, never colour
 * alone. "On time" is the Ok word; late / early are Warn; a missing clock-out is Bad; facts
 * about the record (corrected, replaced, outside shift) are Muted words with a hollow glyph.
 */
export function SessionFlags({ s, compact }: { s: FlagSource; compact?: boolean }) {
  const items: React.ReactNode[] = [];
  if (s.status === "open") items.push(<StatusBadge key="open" tone="success">Working now</StatusBadge>);
  if (s.status === "superseded") items.push(<StatusBadge key="sup" tone="muted">Replaced by a fix</StatusBadge>);
  if (s.source === "correction")
    items.push(
      s.correctionId ? (
        <Link key="cor" href={`/attendance/corrections/${s.correctionId}`} className="rounded-xs fine:hover:underline">
          <StatusBadge tone="info">Fixed</StatusBadge>
        </Link>
      ) : (
        <StatusBadge key="cor" tone="info">
          Fixed
        </StatusBadge>
      ),
    );
  if (s.flags.lateMinutes) items.push(<StatusBadge key="late" tone="warning">Late {fmtDuration(s.flags.lateMinutes)}</StatusBadge>);
  if (s.flags.earlyMinutes) items.push(<StatusBadge key="early" tone="warning">Left {fmtDuration(s.flags.earlyMinutes)} early</StatusBadge>);
  if ((s.flags.missingClockOut || s.status === "incomplete") && s.status !== "superseded") items.push(<StatusBadge key="miss" tone="danger">No clock-out</StatusBadge>);
  if (s.flags.offDay) items.push(<StatusBadge key="off" tone="neutral">Off-day work</StatusBadge>);
  else if (s.flags.offShift) items.push(<StatusBadge key="offshift" tone="neutral">Outside shift hours</StatusBadge>);
  if (s.pendingCorrectionId)
    items.push(
      <Link key="pend" href={`/attendance/corrections/${s.pendingCorrectionId}`} className="rounded-xs fine:hover:underline">
        <StatusBadge tone="wait">Fix waiting for approval</StatusBadge>
      </Link>,
    );
  if (items.length === 0) return <StatusBadge tone="success">On time</StatusBadge>;
  return <span className={compact ? "flex flex-wrap gap-x-3 gap-y-1" : "flex flex-wrap gap-x-3 gap-y-1"}>{items}</span>;
}
