/**
 * Public web reader for a shared document (DOC-05, DOC-STYLE D9). Server component that
 * renders the FROZEN client snapshot only, on the paper sheet (DIRECTION.md §5.6): the same
 * anatomy as the PDF (numbered sections in a 44px Sheet-muted gutter, requirement records on
 * hairline rules with priority / provenance tags and the mark-piece classification, registers,
 * figures), Geist Read 16/1.6 at a 68ch measure, Bricolage section heads, light and dark.
 * Nothing is boxed inside the sheet. React escapes every value; links are http(s)/mailto only
 * (validated by the block schema).
 */
import type { ReactNode } from "react";
import {
  CLASSIFICATION_LABEL,
  PRIORITY_LABEL,
  PROVENANCE_LABEL,
  inlineToText,
  outlineOf,
  type Block,
  type BlockOf,
  type Classification,
  type Inline,
} from "@/modules/specs/model/blocks";
import { FIXED_TEXT } from "@/modules/generation/model/assemble";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { MarkPiece, type MarkPieceName } from "@/components/shell/brand";
import type { CommercialSection } from "@/modules/exports/model";
import { commercialParts } from "@/modules/exports/commercial-layout";

/** The four moves → the four drawn mark pieces (keep = stem · connect = node · automate = upper arm · build = lower arm). */
const PIECE: Record<Classification, MarkPieceName> = { keep: "stem", connect: "node", automate: "upper", build: "lower" };

/** Classification mark (§5.6): the 10px mark piece in Sheet-ink with the word beside it, never a letter chip or a coloured dot. */
export function Approach({ c }: { c: Classification | null | undefined }) {
  if (!c) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-cell font-normal whitespace-nowrap text-ink" aria-label={`Approach: ${CLASSIFICATION_LABEL[c]}`}>
      <MarkPiece piece={PIECE[c]} size={10} active />
      <span>{CLASSIFICATION_LABEL[c]}</span>
    </span>
  );
}

const KEY_TOKEN = /((?:REQ|US|NFR)-[A-Z0-9]+-\d+(?:\.AC-\d+)?)/;

/** Table text with requirement keys kept on one line (stable, copyable identifiers; DOC-STYLE B1, D9). */
export function KeyText({ text }: { text: string }) {
  const parts = text.split(KEY_TOKEN);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="tabular whitespace-nowrap">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

function Rich({ content }: { content: readonly Inline[] }) {
  return (
    <>
      {content.map((c, i) => {
        let node: ReactNode = c.text;
        const marks = c.marks ?? [];
        if (marks.includes("code")) node = <code className="rounded-xs bg-wash px-1 text-[0.9em]">{node}</code>;
        if (marks.includes("bold")) node = <strong className="font-semibold">{node}</strong>;
        if (marks.includes("italic")) node = <em>{node}</em>;
        if (marks.includes("underline")) node = <u>{node}</u>;
        if (marks.includes("strike")) node = <s>{node}</s>;
        if (c.href && /^(https?:\/\/|mailto:)/i.test(c.href))
          node = (
            <a href={c.href} rel="noopener noreferrer nofollow" target="_blank" className="underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink">
              {node}
            </a>
          );
        return <span key={i}>{node}</span>;
      })}
    </>
  );
}

/** Fact tag (§5.7): a 22px outline chip; `strong` (Must) is Ink on a Line-strong border. */
const Tag = ({ children, strong }: { children: ReactNode; strong?: boolean }) => <Badge variant={strong ? "default" : "outline"}>{children}</Badge>;

type ReqBlock = BlockOf<"requirement"> | BlockOf<"user_story"> | BlockOf<"nfr">;

function ReqHead({ b }: { b: ReqBlock }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5">
      <span className="tabular font-semibold">{b.reqKey ?? "Unnumbered"}</span>
      <span className={cn("font-semibold", b.status === "withdrawn" && "text-ink-muted line-through")}>{b.title}</span>
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        {b.status === "withdrawn" && <Tag>Withdrawn</Tag>}
        <Tag strong={b.priority === "must"}>{PRIORITY_LABEL[b.priority]}</Tag>
        <Tag>{PROVENANCE_LABEL[b.provenance.kind]}</Tag>
        <Approach c={b.classification} />
      </span>
    </div>
  );
}

/** Provenance (§5.6): the client's words on a 1px Sheet-muted left rule, never a tinted box. */
function Source({ b }: { b: ReqBlock }) {
  const p = b.provenance;
  if (!p.quote && !p.sourceRef) return null;
  return (
    <p className="mt-2 border-l border-ink-muted pl-3 text-cell text-ink-muted">
      Source: {p.quote ? <q className="italic">{p.quote}</q> : null} {p.sourceRef}
    </p>
  );
}

/** DOC-STYLE B1 register display labels, numbered document-wide in document order (same as the PDF and DOCX). */
const REGISTER_PREFIX: Partial<Record<Block["type"], string>> = { assumption: "ASM-", risk: "RSK-", open_question: "OQ-" };

export function registerLabels(blocks: readonly Block[]): Map<string, string> {
  const counters = new Map<string, number>();
  const out = new Map<string, string>();
  for (const b of blocks) {
    const prefix = REGISTER_PREFIX[b.type];
    if (!prefix) continue;
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    out.set(b.id, `${prefix}${String(n).padStart(3, "0")}`);
  }
  return out;
}

/** Tables on paper are ruled, not boxed: a Line-strong rule above and below, hairlines between rows, Label heads in Sheet-muted. */
const TH = "py-2 pr-4 text-left align-bottom text-colhead font-medium text-ink-muted last:pr-0";
const TD = "py-2 pr-4 align-top last:pr-0";
const TABLE_WRAP = "overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const TABLE = "w-full border-y border-line-strong text-cell";
const THEAD = "border-b border-line-strong";
const TBODY = "divide-y divide-line";

function Register({ run, labels }: { run: Block[]; labels: ReadonlyMap<string, string> }) {
  const kind = run[0].type;
  const wrap = (head: ReactNode, rows: ReactNode) => (
    <div tabIndex={0} role="region" aria-label="Register table, scrolls sideways" className={cn("my-5", TABLE_WRAP)}>
      <table className={TABLE}>
        <thead className={THEAD}>{head}</thead>
        <tbody className={TBODY}>{rows}</tbody>
      </table>
    </div>
  );
  if (kind === "glossary_term")
    return wrap(
      <tr>
        <th className={TH}>Term</th>
        <th className={TH}>Definition</th>
      </tr>,
      run.map((b) => (b.type === "glossary_term" ? <tr key={b.id}><td className={cn(TD, "font-medium whitespace-nowrap")}>{b.term}</td><td className={TD}>{b.definition}</td></tr> : null)),
    );
  if (kind === "assumption")
    return wrap(
      <tr>
        <th className={TH}>#</th>
        <th className={TH}>Assumption</th>
        <th className={TH}>Owner</th>
      </tr>,
      run.map((b) => (b.type === "assumption" ? <tr key={b.id}><td className={cn(TD, "tabular whitespace-nowrap")}>{labels.get(b.id)}</td><td className={TD}>{b.text}</td><td className={TD}>{b.owner || "—"}</td></tr> : null)),
    );
  if (kind === "risk")
    return wrap(
      <tr>
        <th className={TH}>#</th>
        <th className={TH}>Risk</th>
        <th className={TH}>Likelihood / impact</th>
        <th className={TH}>Mitigation</th>
      </tr>,
      run.map((b) =>
        b.type === "risk" ? (
          <tr key={b.id}>
            <td className={cn(TD, "tabular whitespace-nowrap")}>{labels.get(b.id)}</td>
            <td className={TD}>{b.text}</td>
            <td className={cn(TD, "whitespace-nowrap capitalize")}>
              {b.likelihood} / {b.impact}
            </td>
            <td className={TD}>{b.mitigation || "—"}</td>
          </tr>
        ) : null,
      ),
    );
  return wrap(
    <tr>
      <th className={TH}>#</th>
      <th className={TH}>Question</th>
      <th className={TH}>Status</th>
    </tr>,
    run.map((b) =>
      b.type === "open_question" ? (
        <tr key={b.id}>
          <td className={cn(TD, "tabular whitespace-nowrap")}>{labels.get(b.id)}</td>
          <td className={TD}>
            {b.text}
            {b.answer && <span className="mt-1 block text-ink-muted">{b.answer}</span>}
          </td>
          <td className={cn(TD, "whitespace-nowrap")}>{b.status === "answered" ? "Answered" : b.status === "assumed" ? "Assumed" : b.blocking ? "Open (blocking)" : "Open"}</td>
        </tr>
      ) : null,
    ),
  );
}

const REGISTER = new Set(["glossary_term", "assumption", "risk", "open_question"]);

/** Fallback callout labels when the block has no leading bold run (same as the DOCX kit). */
const CALLOUT_LABEL = { note: "Note.", info: "Implementation note.", warning: "Warning.", decision: "Decision." } as const;

export interface DrawnDiagram {
  /** `data:image/svg+xml` URL of the sanitized drawing (inert as an image source). */
  src: string;
  width: number | null;
  height: number | null;
}

/** The section number hangs in the sheet's 44px gutter on wide screens and sits inline on phones. */
function SectionNumber({ no }: { no: string }) {
  return <span className="tabular mr-2 font-medium text-ink-muted md:absolute md:top-[0.2em] md:-left-11 md:mr-0 md:text-cell md:leading-none">{no}</span>;
}

export function DocBody({
  blocks,
  imageUrl,
  numbered = true,
  diagrams = {},
  after = {},
}: {
  blocks: readonly Block[];
  imageUrl: (fileId: string) => string;
  numbered?: boolean;
  /** Drawn diagrams by diagram block id; a block without one prints its Mermaid source. */
  diagrams?: Readonly<Record<string, DrawnDiagram>>;
  /** Content printed right after the block with this id (the commercial section after its heading). */
  after?: Readonly<Record<string, ReactNode>>;
}) {
  const numbers = new Map(numbered ? outlineOf(blocks).map((o) => [o.id, o.number]) : []);
  const labels = registerLabels(blocks);
  const out: ReactNode[] = [];
  let tableNo = 0;
  let figureNo = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (REGISTER.has(b.type)) {
      const run: Block[] = [b];
      while (i + 1 < blocks.length && blocks[i + 1].type === b.type) run.push(blocks[++i]);
      out.push(<Register key={b.id} run={run} labels={labels} />);
      continue;
    }
    switch (b.type) {
      case "heading": {
        const no = numbers.get(b.id);
        const Tag = b.level === 1 ? "h2" : b.level === 2 ? "h3" : "h4";
        out.push(
          <Tag
            key={b.id}
            id={`s-${b.id}`}
            className={cn(
              "relative scroll-mt-24 text-balance text-ink",
              b.level === 1 && "kw-head mt-12 mb-3 border-t border-line pt-6 text-[1.625rem] first:mt-0 first:border-0 first:pt-0",
              b.level === 2 && "kw-sub mt-9 mb-2.5 text-[1.1875rem]",
              b.level === 3 && "mt-6 mb-2 text-body font-semibold",
            )}
          >
            {b.level < 3 && no && <SectionNumber no={no} />}
            {b.text} {b.classification && <Approach c={b.classification} />}
          </Tag>,
        );
        break;
      }
      case "paragraph":
        out.push(
          <p key={b.id} className="my-4 kw-read">
            <Rich content={b.content} />
          </p>,
        );
        break;
      case "list": {
        const L = b.style === "ordered" ? "ol" : "ul";
        out.push(
          <L key={b.id} className={cn("my-4 kw-read space-y-1.5 pl-6 marker:text-ink-muted", b.style === "ordered" ? "list-decimal marker:tabular-nums" : "list-disc")}>
            {b.items.map((it, j) => (
              <li key={j} className="pl-1">
                <Rich content={it} />
              </li>
            ))}
          </L>,
        );
        break;
      }
      case "table": {
        tableNo++;
        const [head, ...rest] = b.headerRow ? b.rows : [null, ...b.rows];
        out.push(
          <figure key={b.id} className="my-6">
            {b.caption && (
              <figcaption className="mb-2 text-cell text-ink-muted">
                Table {tableNo}. {b.caption}
              </figcaption>
            )}
            <div tabIndex={0} role="region" aria-label={b.caption ? `Table: ${b.caption}, scrolls sideways` : "Table, scrolls sideways"} className={TABLE_WRAP}>
              <table className={TABLE}>
                {head && (
                  <thead className={THEAD}>
                    <tr>
                      {head.map((c, j) => (
                        <th key={j} scope="col" className={TH}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody className={TBODY}>
                  {(rest as string[][]).map((r, j) => (
                    <tr key={j}>
                      {r.map((c, k) => (
                        <td key={k} className={TD}>
                          <KeyText text={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </figure>,
        );
        break;
      }
      case "callout": {
        // DOC-STYLE B5: every callout opens with a bold label sentence, which is the block's first bold run
        // (else the tone's fallback label). The fixed Blueprint disclaimer gets its own quiet style and no label.
        const disclaimer = inlineToText(b.content).trim() === FIXED_TEXT.blueprintDisclaimer;
        const [first, ...rest] = b.content;
        const ownLabel = !disclaimer && first?.marks?.includes("bold") ? first.text.trim() : null;
        out.push(
          <div
            key={b.id}
            className={cn(
              "my-5 rounded-xs px-4 py-3.5 text-body leading-[1.55]",
              disclaimer ? "border border-line text-cell text-muted-foreground" : b.tone === "decision" ? "border border-ink" : "bg-wash",
            )}
          >
            {!disclaimer && <span className={cn("mr-1.5 font-semibold", b.tone === "warning" && "text-signal-text")}>{ownLabel ?? CALLOUT_LABEL[b.tone]}</span>}
            <Rich content={ownLabel ? rest : b.content} />
          </div>,
        );
        break;
      }
      case "requirement":
      case "nfr":
      case "user_story":
        out.push(
          <article key={b.id} id={b.reqKey ?? `s-${b.id}`} className="my-4 scroll-mt-24 border-t border-line pt-4 text-body">
            <ReqHead b={b} />
            {b.type === "user_story" ? (
              <p className={cn("mt-2 leading-[1.55]", b.status === "withdrawn" && "text-ink-muted line-through")}>
                <b className="font-semibold">As</b> {b.asA} <b className="font-semibold">I want</b> {b.iWant} <b className="font-semibold">so that</b> {b.soThat}
              </p>
            ) : (
              <p className={cn("mt-2 leading-[1.55]", b.status === "withdrawn" && "text-ink-muted line-through")}>{b.statement}</p>
            )}
            {b.type === "requirement" && b.rationale && <p className="mt-1.5 text-cell text-ink-muted">Rationale: {b.rationale}</p>}
            {b.type === "nfr" && (
              <dl className="mt-2.5 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-cell">
                {(
                  [
                    ["Metric", b.metric],
                    ["Threshold", b.threshold],
                    ["Condition", b.condition],
                    ["Method", b.method],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className="text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Source b={b} />
            {b.type === "user_story" && b.acceptanceCriteria.length > 0 && (
              <div tabIndex={0} role="region" aria-label="Acceptance criteria, scrolls sideways" className={cn("mt-3", TABLE_WRAP)}>
                <table className="w-full text-cell">
                  <thead className={THEAD}>
                    <tr>
                      <th className={TH}>ID</th>
                      <th className={TH}>Path</th>
                      <th className={TH}>Criterion</th>
                    </tr>
                  </thead>
                  <tbody className={TBODY}>
                    {b.acceptanceCriteria.map((ac, j) => (
                      <tr key={ac.id}>
                        <td className={cn(TD, "tabular whitespace-nowrap")}>{b.reqKey ? `${b.reqKey}.AC-${j + 1}` : `AC-${j + 1}`}</td>
                        <td className={cn(TD, "text-ink-muted capitalize")}>{ac.kind}</td>
                        <td className={TD}>
                          <b className="font-semibold">Given</b> {ac.given} <b className="font-semibold">when</b> {ac.when} <b className="font-semibold">then</b> {ac.then}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {b.traces.length > 0 && <p className="mt-1.5 text-cell text-ink-muted">Traces to {b.traces.join(", ")}</p>}
          </article>,
        );
        break;
      case "image":
        if (b.fileId) {
          figureNo++;
          out.push(
            <figure key={b.id} className="my-6">
              {/* eslint-disable-next-line @next/next/no-img-element -- token-scoped private image */}
              <img src={imageUrl(b.fileId)} alt={b.alt || b.caption || "Figure"} className="mx-auto max-h-[36rem] rounded-xs bg-white ring-1 ring-line" loading="lazy" />
              <figcaption className="mt-2 text-cell text-ink-muted">
                Figure {figureNo}. {b.caption}
              </figcaption>
            </figure>,
          );
        }
        break;
      case "diagram": {
        figureNo++;
        const drawn = diagrams[b.id];
        out.push(
          drawn ? (
            <figure key={b.id} className="my-6">
              {/* Diagrams sit on white in both themes: the drawing's ink and paper colours are fixed. */}
              <div tabIndex={0} role="region" aria-label={`${b.caption || "Diagram"}, scrolls sideways`} className={cn("rounded-xs bg-white p-4 ring-1 ring-line", TABLE_WRAP)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- inline data: URL of a sanitized SVG (scripts never run in an image element) */}
                <img
                  src={drawn.src}
                  alt={b.caption || "Diagram"}
                  width={drawn.width ?? undefined}
                  height={drawn.height ?? undefined}
                  // Fit the column, but never shrink labels below about 3/4 size: wide diagrams scroll sideways instead.
                  style={drawn.width ? { width: "100%", minWidth: Math.round(drawn.width * 0.75), maxWidth: drawn.width } : undefined}
                  className={cn("mx-auto h-auto", !drawn.width && "max-w-full")}
                />
              </div>
              <figcaption className="mt-2 text-cell text-ink-muted">
                Figure {figureNo}. {b.caption}
              </figcaption>
            </figure>
          ) : (
            <figure key={b.id} className="my-6">
              <pre tabIndex={0} aria-label={`${b.caption || "Diagram"} source, scrolls sideways`} className={cn("rounded-xs bg-wash p-4 text-cell leading-relaxed whitespace-pre-wrap", TABLE_WRAP)}>{b.source}</pre>
              <figcaption className="mt-2 text-cell text-ink-muted">
                Figure {figureNo}. {b.caption} Diagram source.
              </figcaption>
            </figure>
          ),
        );
        break;
      }
      default:
        // pricing_ref and page_break render nothing on the web; registers are handled above.
        break;
    }
    if (after[b.id]) out.push(<div key={`${b.id}-after`}>{after[b.id]}</div>);
  }
  return <>{out}</>;
}

/** Contents rail: 28px rows in Cell, Muted at rest, Ink on hover; level-2 entries indented. */
export function Outline({ blocks, numbered = true }: { blocks: readonly Block[]; numbered?: boolean }) {
  const entries = outlineOf(blocks).filter((o) => o.level <= 2);
  return (
    <ol className="text-ui">
      {entries.map((o) => (
        <li key={o.id}>
          <a
            href={`#s-${o.id}`}
            className={cn(
              "flex min-h-8 items-baseline gap-2 rounded-[8px] px-2 py-1.5 text-ink-2 transition-colors duration-(--dur-hover) ease-out fine:hover:bg-raised fine:hover:text-ink coarse:min-h-11 coarse:items-center",
              o.level === 2 && "pl-5 text-micro font-normal",
            )}
          >
            {numbered && <span className="tabular shrink-0">{o.number}</span>}
            <span className="min-w-0">{o.text}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

/**
 * Body of the commercial section on the share page (client_priced links only). Its numbered heading is the
 * body's own "Commercial terms" H1, placed before "Next steps" exactly as in the PDF and Word copies; the
 * parts and their order come from `commercialParts`, shared with both.
 */
export function CommercialTerms({ section }: { section: CommercialSection }) {
  return (
    <div>
      {commercialParts(section).map((part) => (
        <section key={part.key} aria-labelledby={`commercial-${part.key}`}>
          <h3 id={`commercial-${part.key}`} className="kw-sub mt-9 mb-2.5 text-[1.1875rem] text-balance text-ink">
            {part.title}
          </h3>
          {part.blocks.map((b, i) => {
            if (b.type === "paragraph")
              return (
                <p key={i} className="my-4 kw-read">
                  {b.text}
                </p>
              );
            if (b.type === "list")
              return (
                <ul key={i} className="my-4 kw-read list-disc space-y-1.5 pl-6 marker:text-ink-muted">
                  {b.items.map((it, j) => (
                    <li key={j} className="pl-1">
                      {it}
                    </li>
                  ))}
                </ul>
              );
            const last = b.rows.length - 1;
            return (
              <div key={i} tabIndex={0} role="region" aria-label="Commercial terms table, scrolls sideways" className={cn("my-5", TABLE_WRAP)}>
                <table className={TABLE}>
                  <thead className={THEAD}>
                    <tr>
                      {b.header.map((h, c) => (
                        <th key={c} scope="col" className={cn(TH, b.numeric.includes(c) && "text-right")}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className={TBODY}>
                    {b.rows.map((r, j) => (
                      <tr key={j} className={cn(b.totalRow && j === last && "font-semibold")}>
                        {r.map((cell, c) => (
                          <td key={c} className={cn(TD, b.numeric.includes(c) && "tabular text-right")}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
