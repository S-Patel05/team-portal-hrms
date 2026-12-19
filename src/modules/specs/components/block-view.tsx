/**
 * Read-only rendering of spec blocks on the paper sheet (reader, review workspace, diff,
 * proposal reviewer copy). No hooks and no server-only imports, so both server and client
 * components can use it. Every block type is handled (exhaustive switch). Text is always
 * escaped by React; links are restricted to http(s)/mailto by the schema; images come only
 * from private storage.
 *
 * Typography follows DIRECTION.md §5.6: Head 26 for sections with the number hanging in the
 * sheet's left column, Read 16/1.6 at 60–68ch, blocks separated by a 1px rule and 24px,
 * nothing boxed inside the sheet. State is a glyph plus a word; classification is a mark piece.
 */
import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { NFR_CATEGORIES, type Block, type BlockOf, type Inline } from "../model/blocks";
import { ClassificationBadge, PriorityText, ProvenanceBadge, ReqKey } from "./badges";

function assertNever(x: never): never {
  throw new Error(`Unhandled block ${JSON.stringify(x)}`);
}

export function InlineText({ content }: { content: readonly Inline[] }) {
  if (content.length === 0) return null;
  return (
    <>
      {content.map((c, i) => {
        let node: ReactNode = c.text;
        if (c.marks?.includes("code")) node = <code className="rounded-xs bg-ink/8 px-1 py-px font-sans text-[0.9375em]">{node}</code>;
        if (c.marks?.includes("bold")) node = <strong className="font-medium">{node}</strong>;
        if (c.marks?.includes("italic")) node = <em>{node}</em>;
        if (c.marks?.includes("underline")) node = <u className="underline-offset-[0.2em]">{node}</u>;
        if (c.marks?.includes("strike")) node = <s className="text-ink-muted">{node}</s>;
        if (c.href)
          node = (
            <a href={c.href} target="_blank" rel="noopener noreferrer nofollow" className="text-ink underline underline-offset-[0.2em] decoration-line-strong fine:hover:decoration-ink">
              {node}
            </a>
          );
        return <span key={i}>{node}</span>;
      })}
    </>
  );
}

/** The measure for running copy on the sheet. */
const READ = "kw-read max-w-[66ch] text-ink";

/** Where a requirement came from: a quote on a 1px Sheet-muted rule, or the inference note. */
function Provenance({ b }: { b: BlockOf<"requirement"> | BlockOf<"user_story"> | BlockOf<"nfr"> }) {
  const p = b.provenance;
  if (p.kind === "client_stated") {
    return (
      <figure className="mt-4 max-w-[62ch] border-l border-ink-muted pl-4">
        <blockquote className="text-body text-ink italic">“{p.quote}”</blockquote>
        <figcaption className="mt-1 text-cell text-ink-muted">Client-stated · {p.sourceRef}</figcaption>
      </figure>
    );
  }
  if (p.note) return <p className="mt-3 max-w-[62ch] text-cell text-ink-muted">{p.note}</p>;
  return null;
}

/** key · priority · mark-piece classification · provenance · state word, in Label type above the title. */
function ReqLine({ b, label }: { b: BlockOf<"requirement"> | BlockOf<"user_story"> | BlockOf<"nfr">; label: string }) {
  const withdrawn = b.status === "withdrawn";
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-micro">
      <ReqKey value={b.reqKey} withdrawn={withdrawn} />
      <span className="font-normal text-ink-muted">{label}</span>
      <Dot />
      <PriorityText value={b.priority} />
      {b.classification && (
        <>
          <Dot />
          <ClassificationBadge value={b.classification} />
        </>
      )}
      <span className="ml-auto flex flex-wrap items-center gap-2">
        {withdrawn && <StatusBadge tone="muted">Withdrawn</StatusBadge>}
        <ProvenanceBadge provenance={b.provenance} />
      </span>
    </div>
  );
}

function Dot() {
  return (
    <span aria-hidden className="text-line-strong">
      ·
    </span>
  );
}

/** Rationale and traces as a 112px definition list under the statement. */
function Facts({ items }: { items: [string, ReactNode][] }) {
  const rows = items.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (rows.length === 0) return null;
  return (
    <dl className="mt-3 grid max-w-[66ch] gap-y-1 text-cell">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Traces({ traces }: { traces: string[] }) {
  if (traces.length === 0) return null;
  return <span className="tabular">{traces.join(", ")}</span>;
}

/** A requirement-like block: a rule above, the classification line, the title at Sub 18, then the body. */
function ReqBlock({ withdrawn, children }: { withdrawn: boolean; children: ReactNode }) {
  return <article className={cn("border-t border-line pt-6", withdrawn && "text-ink-muted")}>{children}</article>;
}

function ReqTitle({ children, withdrawn }: { children: ReactNode; withdrawn: boolean }) {
  return <h4 className={cn("kw-sub mt-2.5 max-w-[66ch] text-[1.125rem] text-ink", withdrawn && "text-ink-muted line-through")}>{children}</h4>;
}

const CALLOUT: Record<BlockOf<"callout">["tone"], { label: string; glyph: ReactNode }> = {
  note: { label: "Note", glyph: <StateGlyph shape="hollow" color="muted" size={8} /> },
  info: { label: "Note", glyph: <StateGlyph shape="hollow" color="muted" size={8} /> },
  warning: { label: "Warning", glyph: <StateGlyph shape="half" color="warn" size={8} /> },
  decision: { label: "Decision", glyph: <StateGlyph shape="filled" color="ink" size={8} /> },
};

const NFR_LABEL: Record<(typeof NFR_CATEGORIES)[number], string> = {
  performance: "Performance",
  availability: "Availability",
  security: "Security",
  privacy: "Privacy",
  usability: "Usability",
  accessibility: "Accessibility",
  reliability: "Reliability",
  scalability: "Scalability",
  maintainability: "Maintainability",
  compliance: "Compliance",
  other: "Other",
};

export function BlockView({ block: b, number, canSeePricing = false }: { block: Block; number?: string; canSeePricing?: boolean }) {
  switch (b.type) {
    case "heading": {
      const Tag = `h${Math.min(b.level + 1, 4)}` as "h2" | "h3" | "h4";
      if (b.level === 1) {
        return (
          <div className="mt-9 items-baseline first:mt-0 md:-ml-11 md:grid md:grid-cols-[2.75rem_minmax(0,1fr)]">
            <span className="tabular hidden text-center text-cell text-ink-muted md:block" aria-hidden>
              {number}
            </span>
            <Tag className="kw-head flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[1.625rem] text-ink">
              {number && <span className="sr-only">{number} </span>}
              {number && (
                <span className="tabular text-cell font-normal text-ink-muted md:hidden" aria-hidden>
                  {number}
                </span>
              )}
              <span className="text-balance">{b.text || <span className="font-normal text-ink-muted italic">Untitled section</span>}</span>
              {b.classification && <ClassificationBadge value={b.classification} className="kw-sub text-micro" />}
            </Tag>
          </div>
        );
      }
      return (
        <Tag className={cn("kw-sub flex flex-wrap items-baseline gap-x-3 gap-y-1 text-ink", b.level === 2 ? "mt-7 text-[1.125rem]" : "mt-5 text-[1rem]")}>
          {number && <span className="tabular font-normal text-ink-muted">{number}</span>}
          <span className="text-balance">{b.text || <span className="font-normal text-ink-muted italic">Untitled section</span>}</span>
          {b.classification && <ClassificationBadge value={b.classification} />}
        </Tag>
      );
    }
    case "paragraph":
      return b.content.length ? (
        <p className={READ}>
          <InlineText content={b.content} />
        </p>
      ) : null;
    case "list": {
      const Tag = b.style === "ordered" ? "ol" : "ul";
      return (
        <Tag className={cn(READ, "space-y-1.5 pl-6", b.style === "ordered" ? "list-decimal" : "list-disc", "marker:text-ink-muted")}>
          {b.items.map((it, i) => (
            <li key={i} className="pl-1">
              <InlineText content={it} />
            </li>
          ))}
        </Tag>
      );
    }
    case "table": {
      const [head, ...rest] = b.headerRow ? b.rows : [null, ...b.rows];
      return (
        <figure className="max-w-full overflow-x-auto">
          <table className="w-full border-collapse text-left text-cell text-ink">
            {b.caption && <caption className="pb-2 text-left text-cell text-ink-muted">{b.caption}</caption>}
            {head && (
              <thead>
                <tr>
                  {head.map((c, i) => (
                    <th key={i} scope="col" className="border-b border-line-strong py-2 pr-4 text-micro text-ink-muted whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rest.map((r, ri) =>
                r ? (
                  <tr key={ri} className="border-b border-line last:border-b-0">
                    {r.map((c, ci) => (
                      <td key={ci} className="py-2 pr-4 align-top">
                        {c}
                      </td>
                    ))}
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        </figure>
      );
    }
    case "callout": {
      const t = CALLOUT[b.tone];
      return (
        <aside className="max-w-[66ch] border-y border-line py-3">
          <p className="mb-1 flex items-center gap-1.5 text-micro text-ink-muted">
            {t.glyph}
            {t.label}
          </p>
          <p className="text-body text-ink">
            <InlineText content={b.content} />
          </p>
        </aside>
      );
    }
    case "requirement": {
      const withdrawn = b.status === "withdrawn";
      return (
        <ReqBlock withdrawn={withdrawn}>
          <ReqLine b={b} label="Requirement" />
          <ReqTitle withdrawn={withdrawn}>{b.title}</ReqTitle>
          <p className={cn(READ, "mt-1.5", withdrawn && "text-ink-muted")}>{b.statement}</p>
          <Facts items={[["Why", b.rationale], ["Traces to", <Traces key="t" traces={b.traces} />]]} />
          <Provenance b={b} />
        </ReqBlock>
      );
    }
    case "user_story": {
      const withdrawn = b.status === "withdrawn";
      return (
        <ReqBlock withdrawn={withdrawn}>
          <ReqLine b={b} label="User story" />
          <ReqTitle withdrawn={withdrawn}>{b.title}</ReqTitle>
          <p className={cn(READ, "mt-1.5")}>
            As a <strong className="font-medium">{b.asA}</strong>, I want {b.iWant}, so that {b.soThat}.
          </p>
          {b.acceptanceCriteria.length > 0 ? (
            <ol className="mt-4 max-w-[66ch]" aria-label="Acceptance criteria">
              {b.acceptanceCriteria.map((ac, i) => (
                <li key={ac.id} className="border-t border-line py-3 text-cell first:border-t-0 first:pt-0">
                  <div className="mb-1.5 flex items-center gap-2 text-micro text-ink-muted">
                    <span className="tabular text-ink">AC{i + 1}</span>
                    <span className="font-normal">{ac.kind === "happy" ? "Happy path" : `${ac.kind[0].toUpperCase()}${ac.kind.slice(1)} path`}</span>
                  </div>
                  <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ink">
                    <dt className="text-ink-muted">Given</dt>
                    <dd>{ac.given || <Missing />}</dd>
                    <dt className="text-ink-muted">When</dt>
                    <dd>{ac.when || <Missing />}</dd>
                    <dt className="text-ink-muted">Then</dt>
                    <dd>{ac.then || <Missing />}</dd>
                  </dl>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 flex items-center gap-1.5 text-cell text-warn">
              <StateGlyph shape="half" color="warn" size={8} /> No acceptance criteria yet
            </p>
          )}
          <Facts items={[["Traces to", <Traces key="t" traces={b.traces} />]]} />
          <Provenance b={b} />
        </ReqBlock>
      );
    }
    case "nfr": {
      const withdrawn = b.status === "withdrawn";
      return (
        <ReqBlock withdrawn={withdrawn}>
          <ReqLine b={b} label={`Non-functional · ${NFR_LABEL[b.category]}`} />
          <ReqTitle withdrawn={withdrawn}>{b.title}</ReqTitle>
          <p className={cn(READ, "mt-1.5")}>{b.statement}</p>
          <Facts
            items={[
              ["Metric", b.metric || <Missing />],
              ["Threshold", b.threshold ? <span className="tabular font-medium">{b.threshold}</span> : <Missing />],
              ["Condition", b.condition || <Missing />],
              ["Verified by", b.method || <Missing />],
            ]}
          />
          <Provenance b={b} />
        </ReqBlock>
      );
    }
    case "glossary_term":
      return (
        <dl className="grid max-w-[66ch] gap-1 border-b border-line py-2.5 text-body sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4">
          <dt className="font-medium text-ink">{b.term}</dt>
          <dd className="text-ink">{b.definition || <Missing />}</dd>
        </dl>
      );
    case "assumption":
      return (
        <div className="grid max-w-[66ch] grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 text-body">
          <StatusBadge tone={b.acknowledged ? "success" : "warning"} className="mt-1">
            {b.acknowledged ? "Acknowledged" : "Needs acknowledgement"}
          </StatusBadge>
          <div className="min-w-0">
            <p className="text-ink">{b.text}</p>
            {(b.owner || b.validateBy) && (
              <p className="mt-0.5 text-cell text-ink-muted">
                {b.owner && <>Owner {b.owner}</>}
                {b.owner && b.validateBy && " · "}
                {b.validateBy && <>Validate by {b.validateBy}</>}
              </p>
            )}
          </div>
        </div>
      );
    case "risk":
      return (
        <div className="max-w-[66ch] border-t border-line pt-4 text-body">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro">
            <span className="text-ink">Risk</span>
            <StatusBadge tone={b.likelihood === "high" ? "danger" : b.likelihood === "medium" ? "warning" : "neutral"}>{b.likelihood} likelihood</StatusBadge>
            <StatusBadge tone={b.impact === "high" ? "danger" : b.impact === "medium" ? "warning" : "neutral"}>{b.impact} impact</StatusBadge>
            {b.owner && <span className="font-normal text-ink-muted">Owner {b.owner}</span>}
          </div>
          <p className="mt-2 text-ink">{b.text}</p>
          {b.mitigation && <Facts items={[["Mitigation", b.mitigation]]} />}
        </div>
      );
    case "open_question":
      return (
        <div className="max-w-[66ch] border-t border-line pt-4 text-body">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro">
            <span className="text-ink">Open question</span>
            <StatusBadge tone={b.status === "open" ? "warning" : b.status === "answered" ? "success" : "info"}>
              {b.status === "open" ? "Open" : b.status === "answered" ? "Answered" : "Assumed"}
            </StatusBadge>
            {b.blocking && b.status === "open" && <StatusBadge tone="danger">Blocks agreement</StatusBadge>}
            {(b.area || b.owner) && <span className="font-normal text-ink-muted">{[b.area, b.owner].filter(Boolean).join(" · ")}</span>}
          </div>
          <p className="mt-2 font-medium text-ink">{b.text}</p>
          <Facts items={[["Why it matters", b.whyItMatters], [b.status === "assumed" ? "Assumed" : "Answer", b.answer]]} />
        </div>
      );
    case "image":
      return (
        <figure className="max-w-[66ch]">
          {b.fileId ? (
            // eslint-disable-next-line @next/next/no-img-element -- private, session-checked image route
            <img src={`/api/files/${b.fileId}/avatar`} alt={b.alt} className="max-h-[28rem] rounded-xs border border-line object-contain" loading="lazy" />
          ) : (
            <div className="grid h-32 place-items-center border border-line text-cell text-ink-muted">No image uploaded</div>
          )}
          {b.caption && <figcaption className="mt-1.5 text-cell text-ink-muted">{b.caption}</figcaption>}
        </figure>
      );
    case "diagram":
      return (
        <figure className="max-w-full">
          <div className="overflow-x-auto border-y border-line">
            <div className="flex items-center justify-between py-1.5 text-micro text-ink-muted">
              <span>{b.caption || "Diagram"}</span>
              <span className="font-normal">Mermaid source</span>
            </div>
            <pre className="py-2.5 font-sans text-cell leading-relaxed whitespace-pre text-ink">{b.source}</pre>
          </div>
        </figure>
      );
    case "pricing_ref":
      // Only reaches here for pricing.view holders (the audience view strips it otherwise).
      return canSeePricing ? (
        <div className="flex max-w-[66ch] items-start gap-3 border-y border-line py-3 text-body">
          <Lock className="mt-1 size-4 text-ink-muted" aria-hidden />
          <div>
            <p className="font-medium text-ink">{b.label || "Pricing reference"}</p>
            <p className="text-cell text-ink-muted">Resolved from the proposal&apos;s pricing for pricing holders only · {b.optionId}</p>
          </div>
        </div>
      ) : null;
    case "page_break":
      return (
        <div role="separator" aria-label="Page break" className="flex items-center gap-3 py-2 text-micro font-normal text-ink-muted">
          <span className="h-px flex-1 bg-line" />
          Page break
          <span className="h-px flex-1 bg-line" />
        </div>
      );
    default:
      return assertNever(b);
  }
}

function Missing() {
  return (
    <span className="inline-flex items-center gap-1.5 text-warn">
      <StateGlyph shape="half" color="warn" size={8} /> Missing
    </span>
  );
}
