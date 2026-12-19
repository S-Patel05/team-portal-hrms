"use client";

import { SHEET_INK } from "./sheet-ink";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight } from "lucide-react";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { BLOCK_LABEL, type Block } from "../model/blocks";
import type { DiffEntry, DocDiff, FieldChange, WordPart } from "../model/diff";
import { blockText } from "../model/text";
import { BlockView } from "./block-view";
import { ReqKey } from "./badges";

/**
 * Word-level change on paper (DIRECTION.md §11.10): insertions in Ink with a 1px underline,
 * deletions struck in Sheet-muted. Never a red or green fill; screen readers hear the words.
 */
export function WordDiff({ parts }: { parts: WordPart[] }) {
  return (
    <span className="whitespace-pre-wrap">
      {parts.map((p, i) =>
        p.op === "eq" ? (
          <span key={i}>{p.text}</span>
        ) : p.op === "ins" ? (
          <ins key={i} className="rounded-[4px] bg-ok-bg px-0.5 font-medium text-ok-ink underline decoration-ok-ink decoration-1 underline-offset-[0.2em] [box-decoration-break:clone]">
            <span className="sr-only">added: </span>
            {p.text}
          </ins>
        ) : (
          <del key={i} className="rounded-[4px] bg-bad-bg px-0.5 text-bad-ink line-through decoration-bad-ink [box-decoration-break:clone]">
            <span className="sr-only">removed: </span>
            {p.text}
          </del>
        ),
      )}
    </span>
  );
}

function Fields({ fields }: { fields: FieldChange[] }) {
  return (
    <dl className="grid max-w-[66ch] gap-y-1.5 text-body">
      {fields.map((f) => (
        <div key={f.field} className="grid gap-0.5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-x-3">
          <dt className="text-meta font-semibold text-ink-2">{f.label}</dt>
          <dd className="text-ink">
            <WordDiff parts={f.parts} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function titleOf(b: Block | null): string {
  if (!b) return "";
  if ("title" in b && typeof b.title === "string" && b.title) return b.title;
  const t = blockText(b).split("\n")[0];
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}

const KIND_WORD = { added: "Added", removed: "Removed", modified: "Changed", unchanged: "Unchanged" } as const;
/** Each kind of change is tint + icon + word (DIRECTION-V3 §4.4), so it never rides on colour alone. */
const KIND_TONE = { added: "ok", removed: "bad", modified: "info", unchanged: "neutral" } as const;

/** One changed block on the sheet: a 2px Ink rule on its left, the change word, then the block. */
function Entry({ e, first, label }: { e: DiffEntry; first: boolean; label: string }) {
  const block = e.after ?? e.before!;
  const changed = e.kind !== "unchanged";
  return (
    <li id={`diff-${e.blockId}`} className={cn("relative scroll-mt-24 border-t border-line pt-5 first:border-t-0 first:pt-0", changed && "before:absolute before:-left-3 before:top-5 before:bottom-0 before:w-0.5 before:bg-ink first:before:top-0 md:before:-left-6")}>
      <div className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta">
        <StatusBadge tone={KIND_TONE[e.kind]} size="sm">
          {first && changed ? `${KIND_WORD[e.kind]} in ${label}` : KIND_WORD[e.kind]}
        </StatusBadge>
        {e.moved && (
          <StatusBadge tone="neutral" size="sm">
            Moved
          </StatusBadge>
        )}
        <span className="font-medium text-ink-2">{BLOCK_LABEL[block.type]}</span>
        {e.reqKey && <ReqKey value={e.reqKey} />}
        {(e.kind === "modified" || e.kind === "unchanged") && <span className="truncate font-normal text-ink">{titleOf(e.after)}</span>}
      </div>
      {e.kind === "modified" ? (
        <div className="space-y-3">
          {e.fields.length > 0 && <Fields fields={e.fields} />}
          {e.acceptance.length > 0 && (
            <div className="max-w-[66ch] border-t border-line pt-3">
              <p className="mb-2 text-meta font-semibold text-ink-2">Acceptance criteria</p>
              <ul className="space-y-3">
                {e.acceptance.map((a) => (
                  <li key={a.id} className="text-body">
                    <p className="mb-1 text-meta font-semibold text-ink">{a.kind === "added" ? "Criterion added" : a.kind === "removed" ? "Criterion removed" : "Criterion changed"}</p>
                    {a.kind === "modified" ? (
                      <Fields fields={a.fields} />
                    ) : (
                      <p className={cn("text-ink", a.kind === "removed" && "text-ink-muted line-through decoration-ink-muted")}>
                        Given {(a.after ?? a.before)?.given}; when {(a.after ?? a.before)?.when}; then {(a.after ?? a.before)?.then}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : e.kind === "unchanged" ? null : (
        <div className={cn(e.kind === "removed" && "text-ink-muted [&_*]:text-ink-muted [&_h4]:line-through [&_p]:line-through [&_p]:decoration-ink-muted")}>
          <BlockView block={block} canSeePricing />
        </div>
      )}
    </li>
  );
}

/** The difference between two versions: a ledger of counts, then the changed blocks on one sheet. */
export function DiffView({ diff, labels, index = 2 }: { diff: DocDiff; labels: { a: string; b: string }; index?: number }) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const entries = useMemo(() => (showUnchanged ? diff.entries : diff.entries.filter((e) => e.kind !== "unchanged" || e.moved)), [diff, showUnchanged]);
  const s = diff.stats;
  const firstChanged = entries.find((e) => e.kind !== "unchanged")?.blockId;
  return (
    <div className="space-y-6">
      <Section
        title="What changed"
        count={`${labels.a} → ${labels.b}`}
        index={index}
        contentClassName="pt-0"
        actions={
          <label className="flex min-h-8 items-center gap-2 text-ui text-ink-2 coarse:min-h-11">
            <Checkbox checked={showUnchanged} onCheckedChange={(v) => setShowUnchanged(v === true)} />
            Show unchanged <span className="tabular">({s.unchanged})</span>
          </label>
        }
      >
        {diff.identical ? (
          <p className="py-3 text-body text-ink">These two versions have identical content.</p>
        ) : (
          <div className="grid gap-x-8 md:grid-cols-2">
            <Ledger>
              <LedgerRow label="Added" value={s.added} state={s.added > 0 ? <StatusBadge tone="success" dot /> : undefined} />
              <LedgerRow label="Changed" value={s.modified} state={s.modified > 0 ? <StatusBadge tone="info" dot /> : undefined} />
              <LedgerRow label="Removed" value={s.removed} state={s.removed > 0 ? <StatusBadge tone="bad" dot /> : undefined} />
              <LedgerRow label="Moved" value={s.moved} />
            </Ledger>
            <div className="mt-3 md:mt-0">
              <p className="text-meta font-semibold text-ink-2">Requirement changes</p>
              {diff.requirementChanges.length === 0 ? (
                <p className="mt-1.5 text-cell text-ink-muted">No requirement, user story or quality target changed.</p>
              ) : (
                <ul className="mt-1 border-t border-line">
                  {diff.requirementChanges.map((r) => (
                    <li key={r.blockId} className="flex min-h-8 items-center gap-3 border-b border-line text-cell">
                      <a href={`#diff-${r.blockId}`} className="flex min-w-0 flex-1 items-center gap-2 rounded-xs text-ink underline-offset-[0.2em] fine:hover:underline">
                        <ReqKey value={r.reqKey} withdrawn={r.change === "withdrawn"} />
                        <span className="truncate">{r.title || "(untitled)"}</span>
                      </a>
                      <span className="shrink-0 text-ink-muted capitalize">{r.change}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Section>
      {entries.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">Nothing changed between these versions.</p>
      ) : (
        <PaperSheet className={SHEET_INK} index={index + 1} kicker={{ left: `${labels.a} → ${labels.b}`, right: `${s.added + s.modified + s.removed} part${s.added + s.modified + s.removed === 1 ? "" : "s"} changed` }}>
          <ol className="flex flex-col gap-5">
            {entries.map((e) => (
              <Entry key={`${e.kind}-${e.blockId}`} e={e} first={e.blockId === firstChanged} label={labels.b} />
            ))}
          </ol>
        </PaperSheet>
      )}
    </div>
  );
}

export function ComparePicker({ base, a, b, options }: { base: string; a: string; b: string; options: { ref: string; label: string }[] }) {
  const router = useRouter();
  const go = (na: string, nb: string) => router.push(`${base}/compare?a=${na}&b=${nb}`);
  return (
    <div className="kw-settle flex flex-wrap items-end gap-3" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="grid gap-1">
        <label htmlFor="cmp-a" className="text-cell text-ink-muted">
          From
        </label>
        <Select value={a} onValueChange={(v) => go(v, b)}>
          <SelectTrigger id="cmp-a" className="w-[min(18rem,80vw)]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.ref} value={o.ref}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button variant="outline" size="icon" aria-label="Swap the two versions" onClick={() => go(b, a)}>
        <ArrowLeftRight />
      </Button>
      <div className="grid gap-1">
        <label htmlFor="cmp-b" className="text-cell text-ink-muted">
          To
        </label>
        <Select value={b} onValueChange={(v) => go(a, v)}>
          <SelectTrigger id="cmp-b" className="w-[min(18rem,80vw)]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.ref} value={o.ref}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
