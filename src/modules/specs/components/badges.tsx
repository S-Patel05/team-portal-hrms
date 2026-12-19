import { Cable, Hammer, PackageCheck, Workflow, type LucideIcon } from "lucide-react";
import { AREA_TILE, type AreaHue } from "@/components/shell/area";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  CLASSIFICATION_HINT,
  CLASSIFICATION_LABEL,
  PRIORITY_LABEL,
  PROVENANCE_LABEL,
  type Classification,
  type Priority,
  type Provenance,
} from "../model/blocks";
import type { CrStatus, ReviewStatus, VersionState } from "../model/dto";

/**
 * The spec vocabulary (DIRECTION-V3 §4.4, §10): state is tint + icon + an adjective, facts are
 * outline tags, the approach is an area-tinted chip. Nothing here is orange and nothing is purple
 * (purple means AI).
 */

/** Provenance is a first-class chip: where a requirement came from. Client-stated is the key fact (Ink). */
export function ProvenanceBadge({ provenance, className }: { provenance: Provenance; className?: string }) {
  const key = provenance.kind === "client_stated";
  return (
    <Badge variant={key ? "default" : "outline"} className={cn("tabular", className)} title={provenance.kind === "client_stated" ? `Source: ${provenance.sourceRef}` : provenance.note || undefined}>
      {PROVENANCE_LABEL[provenance.kind]}
    </Badge>
  );
}

/** Approach colours are wayfinding, not status (DIRECTION-V3 §4.4, §4.6): purple stays for AI only. */
const CLASS_LOOK: Record<Classification, { hue: AreaHue; icon: LucideIcon }> = {
  keep: { hue: "slate", icon: PackageCheck },
  connect: { hue: "sky", icon: Cable },
  automate: { hue: "indigo", icon: Workflow },
  build: { hue: "gold", icon: Hammer },
};

/** Keep / Connect / Automate / Build (SPEC-13): an icon on its area tile plus the word, with a one-line hint. */
export function ClassificationBadge({ value, className, active = true }: { value: Classification; className?: string; active?: boolean }) {
  const look = CLASS_LOOK[value];
  return (
    <span
      title={CLASSIFICATION_HINT[value]}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface pr-2 pl-0.5 text-meta font-semibold whitespace-nowrap text-ink",
        !active && "text-ink-2",
        className,
      )}
    >
      <span className={cn("grid size-5 place-items-center rounded-full", active ? AREA_TILE[look.hue] : "bg-raised text-ink-3")}>
        <look.icon className="size-3" aria-hidden />
      </span>
      {CLASSIFICATION_LABEL[value]}
    </span>
  );
}

export function PriorityText({ value, className }: { value: Priority; className?: string }) {
  return <span className={cn("text-micro", value === "must" ? "text-ink" : "font-normal text-ink-muted", className)}>{PRIORITY_LABEL[value]}</span>;
}

/** The permanent requirement key, tabular Label type; struck in Muted once withdrawn. */
export function ReqKey({ value, withdrawn, className }: { value: string | null; withdrawn?: boolean; className?: string }) {
  return (
    <span className={cn("tabular text-micro whitespace-nowrap text-ink", withdrawn && "text-ink-muted line-through", !value && "font-normal text-ink-muted italic", className)}>
      {value ?? "New"}
    </span>
  );
}

const VERSION_TONE: Record<VersionState, StatusTone> = { saved: "neutral", baselined: "success", superseded: "muted" };
export function VersionStateBadge({ state, baselineNo }: { state: VersionState; baselineNo?: number | null }) {
  const label = state === "baselined" ? "Agreed" : state === "superseded" ? (baselineNo ? "Agreed earlier, replaced" : "Replaced") : "Saved";
  return <StatusBadge tone={VERSION_TONE[state]}>{label}</StatusBadge>;
}

const CR_TONE: Record<CrStatus, StatusTone> = {
  proposed: "neutral",
  in_progress: "info",
  submitted: "warning",
  approved: "success",
  rejected: "danger",
  withdrawn: "muted",
};
export const CR_LABEL: Record<CrStatus, string> = {
  proposed: "Proposed",
  in_progress: "In progress",
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Sent back",
  withdrawn: "Withdrawn",
};
export function CrStatusBadge({ status }: { status: CrStatus }) {
  return <StatusBadge tone={CR_TONE[status]}>{CR_LABEL[status]}</StatusBadge>;
}

export function ReviewStatusBadge({ status, verdict, overdue }: { status: ReviewStatus; verdict: "approved" | "changes_requested" | null; overdue?: boolean }) {
  if (status === "submitted") {
    return verdict === "approved" ? <StatusBadge tone="success">Fits and feasible</StatusBadge> : <StatusBadge tone="danger">Changes requested</StatusBadge>;
  }
  if (status === "cancelled") return <StatusBadge tone="muted">Cancelled</StatusBadge>;
  if (overdue) return <StatusBadge tone="danger">Overdue</StatusBadge>;
  return <StatusBadge tone={status === "in_progress" ? "info" : "wait"}>{status === "in_progress" ? "In review" : "Not started"}</StatusBadge>;
}
