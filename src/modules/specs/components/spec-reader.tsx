"use client";

import { SHEET_INK } from "./sheet-ink";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ListTree, MessageSquare, MessageSquarePlus, Search } from "lucide-react";
import { EmptyState } from "@/components/shell/empty-state";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { BLOCK_LABEL, PROVENANCE_LABEL, isRequirementLike, outlineOf, type Block, type ProvenanceKind } from "../model/blocks";
import { blockText } from "../model/text";
import type { ThreadDTO } from "../model/dto";
import { BlockView } from "./block-view";
import { ReqKey } from "./badges";
import { CommentsPanel } from "./comments-panel";

type Filter = "all" | ProvenanceKind;

/** Plain second names for outline headings people look for by another word (the heading itself is unchanged). */
const OUTLINE_ALIAS: Record<string, string> = {
  "stakeholders and personas": "Who uses it (roles)",
};

/** Short, unique-enough name of a block for control labels ("Requirement REQ-TABL-004 “Nightly sync”"). */
function blockName(b: Block): string {
  if (isRequirementLike(b)) return `${BLOCK_LABEL[b.type]}${b.reqKey ? ` ${b.reqKey}` : ""} “${b.title.slice(0, 60)}”`;
  const text = blockText(b).replace(/\s+/g, " ").trim();
  return text ? `${BLOCK_LABEL[b.type]} “${text.length > 60 ? `${text.slice(0, 57)}…` : text}”` : BLOCK_LABEL[b.type];
}

/**
 * The paper reading surface (DIRECTION.md §11.10): Contents outline · the sheet · the
 * Comments rail at ≥1280px. Below that the outline sits behind a Contents button in the
 * sticky bar and comments move under the sheet. One node: Reply on the focused thread,
 * else Comment (the phone bar's raised node opens the comments).
 */
export function SpecReader({
  documentId,
  blocks,
  threads,
  viewingLabel,
  canComment,
  canSeePricing,
  initialThreadId,
  kicker,
  facts,
}: {
  documentId: string;
  blocks: Block[];
  threads: ThreadDTO[];
  viewingLabel: string;
  canComment: boolean;
  canSeePricing: boolean;
  initialThreadId?: string | null;
  /** The sheet's ruled kicker line: "The company · for {client}" | "{version} · {date}". */
  kicker?: { left?: ReactNode; right?: ReactNode };
  /** One line for the sticky bar on narrow screens ("Working draft · 24 requirements"). */
  facts?: ReactNode;
}) {
  const outline = useMemo(() => outlineOf(blocks), [blocks]);
  const numberOf = useMemo(() => new Map(outline.map((o) => [o.id, o.number])), [outline]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [activeBlock, setActiveBlock] = useState<string | null>(() => threads.find((t) => t.id === initialThreadId)?.blockId ?? null);
  const [composeFor, setComposeFor] = useState<{ blockId: string; quote: string } | null>(null);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [currentSection, setCurrentSection] = useState<string | null>(outline[0]?.id ?? null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentsRef = useRef<HTMLDivElement>(null);

  const openCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of threads) if (!t.resolved) m.set(t.blockId, (m.get(t.blockId) ?? 0) + 1);
    return m;
  }, [threads]);
  const openThreads = threads.filter((t) => !t.resolved).length;

  const requirements = useMemo(() => blocks.filter(isRequirementLike), [blocks]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && filter === "all") return null;
    return requirements.filter((b) => (filter === "all" || b.provenance.kind === filter) && (!q || `${b.reqKey ?? ""} ${blockText(b)}`.toLowerCase().includes(q)));
  }, [requirements, query, filter]);
  const matchIds = useMemo(() => (results ? new Set(results.map((r) => r.id)) : null), [results]);

  const provenanceCounts = useMemo(() => {
    const c: Record<ProvenanceKind, number> = { client_stated: 0, inferred: 0, assumption: 0, standard_practice: 0 };
    for (const r of requirements) if (r.status === "active") c[r.provenance.kind] += 1;
    return c;
  }, [requirements]);

  const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const jump = (blockId: string) => {
    const el = document.getElementById(`block-${blockId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
    setFlashId(blockId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1600);
    el.querySelector<HTMLElement>("[data-block-focus]")?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (activeBlock) {
      const t = setTimeout(() => jump(activeBlock), 150);
      return () => clearTimeout(t);
    }
    // only on first render for deep links
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // track the section in view for the outline highlight
  useEffect(() => {
    const headings = outline.map((o) => document.getElementById(`block-${o.id}`)).filter((x): x is HTMLElement => Boolean(x));
    if (headings.length === 0 || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setCurrentSection(visible[0].target.id.replace("block-", ""));
      },
      { rootMargin: "-80px 0px -70% 0px" },
    );
    headings.forEach((h) => obs.observe(h));
    return () => obs.disconnect();
  }, [outline]);

  // Below xl the comments live under the sheet; focusing a thread scrolls there.
  const showComments = () => {
    if (window.matchMedia("(min-width: 80rem)").matches) return;
    commentsRef.current?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
  };

  const startComment = (blockId: string) => {
    const el = document.getElementById(`block-${blockId}`);
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    const quote = sel && el && sel.anchorNode && el.contains(sel.anchorNode) ? sel.toString().trim().slice(0, 500) : "";
    setActiveBlock(blockId);
    setComposeFor({ blockId, quote });
    showComments();
  };

  // Phones (DIRECTION.md §10): the raised node opens the comments for the document.
  useMobileNode(
    composing
      ? null
      : {
          label: "Comments",
          icon: MessageSquare,
          when: ["engine"],
          onSelect: () => commentsRef.current?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }),
        },
  );

  const panel = (
    <CommentsPanel
      documentId={documentId}
      threads={threads}
      viewingLabel={viewingLabel}
      canComment={canComment}
      activeBlock={activeBlock}
      composeFor={composeFor}
      onComposeDone={() => setComposeFor(null)}
      onSelectThread={(t) => {
        setActiveBlock(t.blockId);
        jump(t.blockId);
      }}
      onClearBlock={() => {
        setActiveBlock(null);
        setComposeFor(null);
      }}
      onCompose={(id) => startComment(id)}
      onComposingChange={setComposing}
      blockLabel={(id) => {
        const b = blocks.find((x) => x.id === id);
        if (!b) return "Removed block";
        if (isRequirementLike(b)) return `${b.reqKey ?? "New"} · ${b.title}`;
        const t = blockText(b).split("\n")[0];
        return t.length > 60 ? `${t.slice(0, 57)}…` : t || "Block";
      }}
    />
  );

  const contents = (
    <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
        <Input
          type="search"
          aria-label="Find a requirement by its key or words"
          placeholder="Key or words"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </div>
      <p className="mt-3 mb-1.5 text-meta font-semibold text-ink-2" id="prov-filter-label">
        Where it came from
      </p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="prov-filter-label">
        {(["all", "client_stated", "inferred", "assumption", "standard_practice"] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-meta font-semibold transition-colors duration-(--dur-hover) ease-out coarse:h-10 coarse:px-3.5",
              filter === f ? "border-transparent bg-a-teal-tile text-ink" : "border-line bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
            )}
          >
            {f === "all" ? "All" : PROVENANCE_LABEL[f]}
            {f !== "all" && <span className="tabular font-normal">{provenanceCounts[f]}</span>}
          </button>
        ))}
      </div>

      {results ? (
        <div className="mt-4" aria-live="polite">
          <div className="mb-1.5 flex items-center justify-between text-meta text-ink-2">
            <span className="tabular">
              {results.length} match{results.length === 1 ? "" : "es"}
            </span>
            <button
              type="button"
              className="inline-flex min-h-7 items-center rounded-[8px] px-1 text-meta font-semibold text-action-ink fine:hover:underline coarse:min-h-10"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Clear search
            </button>
          </div>
          <ul className="border-t border-line">
            {results.map((r) => (
              <li key={r.id} className="border-b border-line">
                <button type="button" onClick={() => jump(r.id)} className="w-full rounded-[10px] px-1.5 py-2 text-left text-ui text-ink fine:hover:bg-raised">
                  <ReqKey value={r.reqKey} withdrawn={r.status === "withdrawn"} />
                  <span className="mt-0.5 block leading-snug">{r.title}</span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="py-3 text-ui text-ink-2">No requirement matches. Try a key like US-TABL-002, or clear the search.</li>}
          </ul>
        </div>
      ) : (
        <nav className="mt-4" aria-label="Contents">
          <p className="mb-2 text-meta font-semibold text-ink-2">Contents</p>
          <ul className="border-l border-line text-ui">
            {outline.map((o) => (
              <li key={o.id}>
                <a
                  href={`#block-${o.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    jump(o.id);
                    history.replaceState(null, "", `#block-${o.id}`);
                    setContentsOpen(false);
                  }}
                  aria-current={currentSection === o.id ? "location" : undefined}
                  className={cn(
                    "-ml-px flex min-h-8 items-baseline gap-2 border-l-2 border-transparent py-1.5 pr-2 font-normal text-ink-2 transition-colors duration-(--dur-hover) ease-out fine:hover:text-ink coarse:min-h-11",
                    o.level === 1 ? "pl-3" : o.level === 2 ? "pl-6" : "pl-9",
                    currentSection === o.id && "rounded-r-[8px] border-a-teal bg-a-teal-tile/60 font-semibold text-ink",
                  )}
                >
                  <span className="tabular shrink-0 text-meta font-medium text-ink-2">{o.number}</span>
                  <span className="min-w-0">
                    {o.text || "Untitled"}
                    {OUTLINE_ALIAS[(o.text ?? "").trim().toLowerCase()] && <span className="block text-meta font-normal text-ink-2">{OUTLINE_ALIAS[(o.text ?? "").trim().toLowerCase()]}</span>}
                  </span>
                </a>
              </li>
            ))}
            {outline.length === 0 && <li className="pl-3 text-ink-2">Headings appear here as they are written.</li>}
          </ul>
        </nav>
      )}
    </>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)] xl:grid-cols-[12.5rem_minmax(0,1fr)_17.5rem] xl:gap-5">
      {/* Contents outline: sticky beside the sheet from lg; behind a button below */}
      <aside className="hidden lg:sticky lg:top-20 lg:block lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:pr-1" aria-label="Contents and search">
        {contents}
      </aside>

      {/* the sheet */}
      <div className="min-w-0">
        {blocks.length === 0 ? (
          <EmptyState piece="lower" hue="teal" title="Nothing written yet" description="The draft is empty. Open Edit to start from the portal outline, with every section ready to fill." />
        ) : (
          <PaperSheet kicker={kicker} index={1} className={cn("pb-10 md:pb-16", SHEET_INK)}>
            <div className="flex flex-col gap-4">
              {blocks.map((b) => {
                const count = openCounts.get(b.id) ?? 0;
                const dimmed = matchIds && isRequirementLike(b) && !matchIds.has(b.id);
                const marked = activeBlock === b.id || flashId === b.id;
                const req = isRequirementLike(b);
                return (
                  <div
                    key={b.id}
                    id={`block-${b.id}`}
                    className={cn(
                      "group/block relative scroll-mt-24 transition-opacity duration-(--dur-ui) ease-out",
                      (canComment || count > 0) && "pr-6 md:pr-0",
                      req && "mt-2",
                      dimmed && "opacity-35",
                      // the focused block: a 2px Ink rule in the sheet's left margin
                      "before:absolute before:-left-3 before:top-0 before:bottom-0 before:w-0.5 before:bg-ink before:opacity-0 before:transition-opacity before:duration-(--dur-ui) md:before:-left-6",
                      marked && "before:opacity-100",
                    )}
                  >
                    <BlockView block={b} number={numberOf.get(b.id)} canSeePricing={canSeePricing} />
                    {(canComment || count > 0) && b.type !== "page_break" && (
                      <button
                        type="button"
                        data-block-focus
                        onClick={() => (count > 0 ? (setActiveBlock(b.id), showComments()) : startComment(b.id))}
                        className={cn(
                          "absolute -right-2 top-0 inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-[8px] px-1 text-meta font-semibold text-ink-2 transition-opacity duration-(--dur-hover) ease-out focus-visible:opacity-100 fine:hover:bg-raised fine:hover:text-ink coarse:h-10 coarse:min-w-10 md:-right-10",
                          b.type === "heading" && b.level === 1 && "top-9 first:top-0",
                          count > 0 ? "opacity-100" : "opacity-0 group-hover/block:opacity-100 group-focus-within/block:opacity-100 [@media(hover:none)]:opacity-60",
                        )}
                        aria-label={count > 0 ? `${count} open comment thread${count === 1 ? "" : "s"} on ${blockName(b)}` : `Comment on ${blockName(b)}`}
                      >
                        {count > 0 ? <MessageSquare className="size-4 text-info-ink" aria-hidden /> : <MessageSquarePlus className="size-4" aria-hidden />}
                        {count > 0 && <span className="tabular">{count}</span>}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </PaperSheet>
        )}

        {/* comments under the sheet below xl */}
        <div ref={commentsRef} id="comments" className="mt-8 scroll-mt-20 xl:hidden">
          {panel}
        </div>

        {/* narrow screens: the outline behind a Contents button in the sticky bar */}
        <div className="lg:hidden">
          <StickyActionBar state={facts}>
            <Button variant="outline" size="sm" onClick={() => setContentsOpen(true)}>
              <ListTree data-icon="inline-start" /> Contents
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href="#comments">
                <MessageSquare data-icon="inline-start" /> Comments{openThreads > 0 && <span className="tabular text-ink-muted">{openThreads}</span>}
              </a>
            </Button>
          </StickyActionBar>
          <Sheet open={contentsOpen} onOpenChange={setContentsOpen}>
            <SheetContent side="bottom" className="overflow-y-auto">
              <SheetHeader>
                <SheetTitle>Contents</SheetTitle>
                <SheetDescription>Jump to a section, or find a requirement by its key or words.</SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">{contents}</div>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Comments rail from xl */}
      <aside className="hidden xl:sticky xl:top-20 xl:block xl:max-h-[calc(100dvh-6rem)] xl:self-start xl:overflow-y-auto xl:pr-1" aria-label="Comments">
        {panel}
      </aside>
    </div>
  );
}
