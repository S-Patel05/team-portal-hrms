import Link from "next/link";
import { FileBadge, FileText, Search } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/shell/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { SpecDocumentSummary } from "../model/dto";

export function SpecSearch({ q, includeArchived, action }: { q: string; includeArchived: boolean; action: string }) {
  return (
    <form action={action} method="get" role="search" className="flex flex-wrap items-center gap-3">
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
        <Input type="search" name="q" defaultValue={q} placeholder="Search by title, project or client" aria-label="Search specifications" className="pl-9" />
      </div>
      <label className="flex min-h-10 items-center gap-2 text-ui text-ink coarse:min-h-11">
        <Checkbox name="archived" value="1" defaultChecked={includeArchived} />
        Include archived
      </label>
      <Button type="submit" variant="outline">
        Search
      </Button>
    </form>
  );
}

/** The state as tint + icon + an adjective (DIRECTION-V3 §4.4). */
function stateWord(d: SpecDocumentSummary) {
  if (d.status === "archived") return <StatusBadge tone="neutral">Archived</StatusBadge>;
  if (d.activeCr) return d.activeCr.status === "submitted" ? <StatusBadge tone="wait">Change waiting for approval</StatusBadge> : <StatusBadge tone="info">Change in progress</StatusBadge>;
  if (d.openReviews > 0) return <StatusBadge tone="info">In review</StatusBadge>;
  if (d.currentBaseline) return <StatusBadge tone="ok">Agreed</StatusBadge>;
  return <StatusBadge tone="neutral">Draft</StatusBadge>;
}

/** One sentence: where the document stands, in plain words. */
function sentenceOf(d: SpecDocumentSummary) {
  const parts: string[] = [];
  if (d.currentBaseline) parts.push(`Version ${d.currentBaseline.versionNo} is agreed with the client.`);
  else if (d.latestVersionNo) parts.push(`Version ${d.latestVersionNo} is saved, not agreed yet.`);
  else parts.push("No version saved yet.");
  if (d.activeCr) parts.push(`Change request ${d.activeCr.key}: ${d.activeCr.title}.`);
  else if (d.openReviews > 0) parts.push(d.openReviews === 1 ? "1 review is open." : `${d.openReviews} reviews are open.`);
  return parts.join(" ");
}

/** Rows of specification documents (SPEC-10: every past spec listed and reopenable): tile · title · sentence · state · time. */
export function SpecRows({ docs, timeZone, showProject, className }: { docs: SpecDocumentSummary[]; timeZone: string; showProject: boolean; className?: string }) {
  return (
    <ul className={cn("divide-y divide-line", className)}>
      {docs.map((d) => (
        <li key={d.id}>
          <Link
            href={`/projects/${d.projectId}/specs/${d.id}`}
            className="group grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-4 transition-colors duration-(--dur-hover) fine:hover:bg-raised sm:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5"
          >
            <AreaTile icon={d.kind === "proposal" ? FileBadge : FileText} hue={d.kind === "proposal" ? "gold" : "teal"} size="sm" className="mt-0.5" />
            <span className="min-w-0">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-row text-ink">{d.title}</span>
                {d.kind === "proposal" && <span className="text-meta text-ink-2">Proposal outline</span>}
              </span>
              <span className="mt-0.5 block text-body text-pretty text-ink-2">
                {showProject && (
                  <>
                    {d.clientName ? `${d.clientName} · ` : ""}
                    {d.projectName}.{" "}
                  </>
                )}
                {sentenceOf(d)}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 text-meta text-ink-2">
                <UserAvatar name={d.createdByName} size="2xs" />
                <span>Started by {d.createdByName}</span>
                <span aria-hidden>·</span>
                <span className="tabular">{d.docCode}</span>
              </span>
            </span>
            <span className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-start-auto sm:flex-col sm:items-end sm:self-center">
              {stateWord(d)}
              <span className="text-meta text-ink-2">
                Updated <DateTimeText value={d.updatedAt} timeZone={timeZone} format="relative" />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
