"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Archive, ArchiveRestore, ChevronDown, Columns2, GitPullRequestArrow, History, MoreHorizontal, Network, Save, Sparkles, Stamp, UserCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { updateDocumentAction } from "../actions";
import type { DraftState, MemberDTO, PersonOption, SpecCapabilities, SpecDocumentSummary } from "../model/dto";
import { MembersDialog } from "./members-dialog";
import { ChangeRequestDialog } from "./cr-form";
import { AssignReviewDialog, BaselineDialog, SaveVersionDialog } from "./dialogs";
import { useAction } from "./use-action";

/**
 * Document actions inside the project frame: the one or two actions for the draft's current
 * state stay visible (edit, save, baseline or raise a change); review assignment, people and
 * lineage actions live in the overflow menu, so the header stays one compact row.
 */
export function DocActions({
  doc,
  caps,
  draft,
  refOptions,
  people,
  members,
  ownerId,
  self,
}: {
  doc: SpecDocumentSummary;
  caps: SpecCapabilities;
  draft: DraftState;
  refOptions: { ref: string; label: string }[];
  people: PersonOption[];
  members: MemberDTO[];
  ownerId: string;
  self: { id: string; name: string };
}) {
  const base = `/projects/${doc.projectId}/specs/${doc.id}`;
  const { run } = useAction();
  const [assignOpen, setAssignOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Dialogs opened from the menu return focus to the menu button when they close.
  const onAssignOpenChange = (open: boolean) => {
    setAssignOpen(open);
    if (!open) requestAnimationFrame(() => moreRef.current?.focus());
  };
  const onPeopleOpenChange = (open: boolean) => {
    setPeopleOpen(open);
    if (!open) requestAnimationFrame(() => moreRef.current?.focus());
  };
  const archived = doc.status === "archived";
  const canAssign = caps.canAssignReview && !archived;
  const hasMenu = canAssign || caps.canManageMembers;
  return (
    <>
      {caps.canEdit && draft.editable && draft.hasUnsavedChanges && (
        <SaveVersionDialog
          documentId={doc.id}
          nextLabel={`v${doc.latestVersionNo + 1}`}
          trigger={
            <Button variant="tonal">
              <Save data-icon="inline-start" /> Save version {doc.latestVersionNo + 1}
            </Button>
          }
        />
      )}
      {caps.canBaseline && !doc.currentBaseline && !archived && (
        <BaselineDialog
          documentId={doc.id}
          options={refOptions}
          trigger={
            <Button variant="outline">
              <Stamp data-icon="inline-start" /> Mark as agreed
            </Button>
          }
        />
      )}
      {doc.currentBaseline && caps.canRequestChange && !archived && (
        <ChangeRequestDialog
          documentId={doc.id}
          projectId={doc.projectId}
          canViewPricing={caps.canViewPricing}
          actorName={self.name}
          trigger={
            <Button variant="outline">
              <GitPullRequestArrow data-icon="inline-start" /> Raise change
            </Button>
          }
        />
      )}
      {hasMenu && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button ref={moreRef} variant="outline" size="icon" aria-label="More actions for this specification">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canAssign && (
              <DropdownMenuItem onSelect={() => setAssignOpen(true)}>
                <UserCheck /> Ask someone to review…
              </DropdownMenuItem>
            )}
            {caps.canManageMembers && (
              <>
                <DropdownMenuItem onSelect={() => setPeopleOpen(true)}>
                  <Users /> People on this specification…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href={`${base}/versions`}>Start a new document from a version…</Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    run(updateDocumentAction, { documentId: doc.id, status: archived ? "active" : "archived" }, { success: archived ? "Specification restored" : "Specification archived" })
                  }
                >
                  {archived ? <ArchiveRestore /> : <Archive />}
                  {archived ? "Restore" : "Archive"}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {canAssign && <AssignReviewDialog documentId={doc.id} options={refOptions} people={people} selfId={self.id} open={assignOpen} onOpenChange={onAssignOpenChange} />}
      {caps.canManageMembers && <MembersDialog documentId={doc.id} ownerId={ownerId} members={members} people={people} open={peopleOpen} onOpenChange={onPeopleOpenChange} />}
    </>
  );
}

/** Six tabs at most, plus More (DIRECTION-V3 Q15, ban A21). Tools that are not part of reading or agreeing live under More. */
const TABS = [
  { href: "", label: "Read" },
  { href: "/edit", label: "Edit" },
  { href: "/changes", label: "Changes" },
  { href: "/reviews", label: "Reviews" },
  { href: "/questions", label: "Questions" },
  { href: "/versions", label: "Versions" },
];
const MORE = [
  { href: "/compare", label: "Compare versions", hint: "Two versions side by side, with what changed marked.", icon: Columns2 },
  { href: "/traceability", label: "Requirement map", hint: "Every requirement with its section, module and where it came from.", icon: Network },
  { href: "/drift", label: "History", hint: "Every saved version, agreement, review and change, kept for good.", icon: History },
  { href: "/engine", label: "AI check", hint: "AI reads the draft for clashes and gaps. A person decides.", icon: Sparkles, ai: true },
];

export function DocTabs({ base, counts }: { base: string; counts: { questions: number; reviews: number; changes: number } }) {
  const pathname = usePathname();
  const badge: Record<string, number> = { "/questions": counts.questions, "/reviews": counts.reviews, "/changes": counts.changes };
  const isActive = (href: string) => (href === "" ? pathname === base : pathname === `${base}${href}` || pathname.startsWith(`${base}${href}/`));
  const moreActive = MORE.find((m) => isActive(m.href));
  const tab =
    "relative -mb-px flex h-11 items-center gap-1.5 rounded-t-[10px] px-3 text-ui text-ink-2 transition-colors duration-(--dur-hover) ease-out after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-action after:opacity-0 fine:hover:bg-raised fine:hover:text-ink";
  return (
    <nav aria-label="Specification sections" className="-mx-4 mb-6 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-0.5">
        {TABS.map((t) => {
          const active = isActive(t.href);
          const n = badge[t.href];
          return (
            <li key={t.href}>
              <Link href={`${base}${t.href}`} aria-current={active ? "page" : undefined} className={cn(tab, active && "font-semibold text-ink after:opacity-100")}>
                {t.label}
                {n ? (
                  <span className="tabular inline-grid h-5 min-w-5 place-items-center rounded-full bg-raised px-1.5 text-[0.75rem] font-bold text-ink">
                    {n}
                    <span className="sr-only"> open</span>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
        <li>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger className={cn(tab, "outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus", moreActive && "font-semibold text-ink after:opacity-100")} aria-current={moreActive ? "page" : undefined}>
              {moreActive ? `More: ${moreActive.label}` : "More"}
              <ChevronDown className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[min(20rem,calc(100vw-2rem))]">
              {MORE.map((m) => (
                <DropdownMenuItem key={m.href} asChild>
                  <Link href={`${base}${m.href}`} aria-current={isActive(m.href) ? "page" : undefined} className="items-start gap-3 py-2.5">
                    <m.icon className={cn("mt-0.5 size-4", m.ai ? "text-ai" : "text-ink-2")} aria-hidden />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-ui font-semibold text-ink">{m.label}</span>
                      <span className="text-meta font-normal text-ink-2">{m.hint}</span>
                    </span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      </ul>
    </nav>
  );
}
