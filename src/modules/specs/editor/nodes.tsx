"use client";

/**
 * Tiptap extensions for the spec editor: global block attributes (blockId via UniqueID,
 * visibility, heading role/classification, table caption) and one `specBlock` atom node
 * whose React node view renders a structured form for each block type.
 */
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { Extension, Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, type Editor, type NodeViewProps } from "@tiptap/react";
import { ArrowDown, ArrowUp, Ban, EyeOff, ImageUp, Lock, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { newId } from "@/platform/ids";
import {
  AC_KINDS,
  BLOCK_LABEL,
  CLASSIFICATIONS,
  CLASSIFICATION_LABEL,
  LEVELS,
  NFR_CATEGORIES,
  PRIORITIES,
  PRIORITY_LABEL,
  PROVENANCE_KINDS,
  PROVENANCE_LABEL,
  type AcceptanceCriterion,
  type BlockType,
} from "../model/blocks";
import { uploadImageAction } from "../actions";
import type { AtomType } from "./convert";

// ---------------------------------------------------------------- context

export interface EditorEnv {
  documentId: string;
  canViewPricing: boolean;
  /** Validation issues per blockId (client-side zod or server). */
  issues: ReadonlyMap<string, string[]>;
}
export const EditorEnvContext = createContext<EditorEnv>({ documentId: "", canViewPricing: false, issues: new Map() });

// ---------------------------------------------------------------- attributes

const jsonAttr = (name: string, fallback: unknown) => ({
  default: fallback,
  parseHTML: (el: HTMLElement) => {
    const raw = el.getAttribute(`data-${name}`);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] === undefined || attrs[name] === null ? {} : { [`data-${name}`]: JSON.stringify(attrs[name]) }),
});

const strAttr = (name: string, fallback: string | null) => ({
  default: fallback,
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? fallback,
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [`data-${name}`]: String(attrs[name]) } : {}),
});

export const TOP_LEVEL_TYPES = ["heading", "paragraph", "bulletList", "orderedList", "table", "specBlock"];

/** visibility on every top-level block; role/classification on headings; caption on tables. */
export const KwAttributes = Extension.create({
  name: "kwAttributes",
  addGlobalAttributes() {
    return [
      { types: TOP_LEVEL_TYPES, attributes: { visibility: strAttr("visibility", "all") } },
      { types: ["heading"], attributes: { role: strAttr("role", "none"), classification: strAttr("classification", null) } },
      { types: ["table"], attributes: { caption: strAttr("caption", "") } },
    ];
  },
});

export const SpecBlockNode = Node.create({
  name: "specBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  isolating: true,
  addAttributes() {
    return { blockType: strAttr("block-type", "requirement"), data: jsonAttr("block", {}) };
  },
  parseHTML() {
    return [{ tag: "div[data-spec-block]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-spec-block": "" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(SpecBlockView);
  },
});

// ---------------------------------------------------------------- helpers

/** Move the top-level node at `pos` up or down by one sibling. */
export function moveTopLevel(editor: Editor, pos: number, dir: -1 | 1) {
  const { state } = editor;
  const $pos = state.doc.resolve(pos);
  if ($pos.depth !== 0) return;
  const index = $pos.index(0);
  const target = index + dir;
  if (target < 0 || target >= state.doc.childCount) return;
  const node = state.doc.child(index);
  const other = state.doc.child(target);
  const tr = state.tr;
  if (dir === -1) {
    const otherPos = pos - other.nodeSize;
    tr.delete(pos, pos + node.nodeSize).insert(otherPos, node);
  } else {
    tr.insert(pos + node.nodeSize + other.nodeSize, node).delete(pos, pos + node.nodeSize);
  }
  editor.view.dispatch(tr.scrollIntoView());
}

// Fields on the paper sheet: a hairline in the sheet's ink, a faint wash, Ink border on focus.
const inputCls =
  "w-full rounded-sm border border-ink/25 bg-ink/4 px-2.5 py-1.5 text-body text-ink outline-none transition-[border-color] duration-(--dur-ui) ease-out placeholder:text-ink-subtle focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function F({ label, id, children, className, hint }: { label: string; id: string; children: ReactNode; className?: string; hint?: string }) {
  return (
    <div className={cn("grid gap-1", className)}>
      <label htmlFor={id} className="text-micro text-ink-muted">
        {label}
      </label>
      {children}
      {hint && <p className="text-micro font-normal text-ink-muted">{hint}</p>}
    </div>
  );
}

function TextIn({ id, value, onChange, placeholder, mono }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean }) {
  return <input id={id} className={cn(inputCls, mono && "tabular text-cell")} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

function AreaIn({ id, value, onChange, placeholder, rows = 2, mono }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; mono?: boolean }) {
  return (
    <textarea
      id={id}
      rows={rows}
      className={cn(inputCls, "resize-y leading-relaxed", mono && "tabular text-cell")}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function SelectIn<T extends string>({ id, value, options, onChange }: { id: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select id={id} className={cn(inputCls, "pr-7")} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Check({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label htmlFor={id} className="flex min-h-7 items-center gap-2 text-cell text-ink">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--ink)]" />
      {label}
    </label>
  );
}

// ---------------------------------------------------------------- node view

type Data = Record<string, unknown>;

export function SpecBlockView(props: NodeViewProps) {
  const { node, updateAttributes, deleteNode, editor, getPos, selected } = props;
  const env = useContext(EditorEnvContext);
  const type = node.attrs.blockType as AtomType;
  const data = (node.attrs.data ?? {}) as Data;
  const blockId = String(node.attrs.blockId ?? "");
  const visibility = node.attrs.visibility === "internal" ? "internal" : "all";
  const uid = useId();
  const id = (f: string) => `${uid}-${f}`;
  const set = (patch: Data) => updateAttributes({ data: { ...data, ...patch } });
  const str = (k: string) => (typeof data[k] === "string" ? (data[k] as string) : "");
  const issues = env.issues.get(blockId) ?? [];
  const isReq = type === "requirement" || type === "user_story" || type === "nfr";
  const reqKey = typeof data.reqKey === "string" ? data.reqKey : null;
  const withdrawn = data.status === "withdrawn";
  const move = (dir: -1 | 1) => {
    const p = typeof getPos === "function" ? getPos() : undefined;
    if (typeof p === "number") moveTopLevel(editor, p, dir);
  };

  if (type === "pricing_ref" && !env.canViewPricing) {
    return (
      <NodeViewWrapper contentEditable={false} className="my-2">
        <div className="border-y border-line py-2 text-cell text-ink-muted">Pricing placeholder (hidden)</div>
      </NodeViewWrapper>
    );
  }

  const title = str("title") || str("term");
  const blockName = `${BLOCK_LABEL[type as BlockType]}${reqKey ? ` ${reqKey}` : ""}${title ? ` “${title.slice(0, 60)}”` : ""}`;
  return (
    <NodeViewWrapper contentEditable={false} data-block-id={blockId} className="my-4">
      {/* A group, not a labelled <section>: dozens of blocks must not each become a region landmark. */}
      <div
        role="group"
        aria-label={blockName}
        className={cn(
          // A block on the sheet: a rule above, a hairline frame on hover, the Signal border while it is the block being edited (the node).
          "-mx-3 rounded-xs border border-transparent border-t-line px-3 pt-3 pb-3 transition-[border-color] duration-(--dur-ui) ease-out fine:hover:border-line",
          selected && "border-signal border-t-signal fine:hover:border-signal",
          issues.length > 0 && !selected && "border-bad/50 border-t-bad/50",
          // Not opacity: dimmed text would drop below 4.5:1. The key is struck through and labelled.
          withdrawn && "border-dashed border-line",
        )}
      >
        <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pb-2 text-micro">
          <span data-drag-handle className="cursor-grab text-ink-muted" title="Drag to move">
            {BLOCK_LABEL[type as BlockType]}
          </span>
          {isReq && (
            <span className={cn("tabular text-ink", withdrawn && "text-ink-muted line-through")} title="Permanent key, allocated by the server when the draft saves">
              {reqKey ?? "Key on save"}
            </span>
          )}
          {withdrawn && <span className="font-normal text-ink-muted">Withdrawn</span>}
          {visibility === "internal" && (
            <span className="flex items-center gap-1 font-normal text-ink-muted">
              <EyeOff className="size-3" aria-hidden /> Internal
            </span>
          )}
          <span className="ml-auto flex items-center gap-0.5">
            <IconBtn label="Move up" target={blockName} onClick={() => move(-1)}>
              <ArrowUp />
            </IconBtn>
            <IconBtn label="Move down" target={blockName} onClick={() => move(1)}>
              <ArrowDown />
            </IconBtn>
            <IconBtn label={visibility === "internal" ? "Show to clients" : "Make internal only"} target={blockName} onClick={() => updateAttributes({ visibility: visibility === "internal" ? "all" : "internal" })}>
              <EyeOff />
            </IconBtn>
            {isReq && reqKey ? (
              <IconBtn label={withdrawn ? "Reinstate" : "Withdraw (keeps the key)"} target={blockName} onClick={() => set({ status: withdrawn ? "active" : "withdrawn" })}>
                {withdrawn ? <RotateCcw /> : <Ban />}
              </IconBtn>
            ) : (
              <IconBtn label="Delete block" target={blockName} onClick={() => deleteNode()} danger>
                <Trash2 />
              </IconBtn>
            )}
          </span>
        </header>
        {issues.length > 0 && (
          <ul role="alert" className="border-t border-line py-1.5 text-cell text-bad">
            {issues.map((i, n) => (
              <li key={n}>{i}</li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 border-t border-line pt-3">
          <Body type={type} data={data} set={set} id={id} str={str} env={env} blockId={blockId} />
        </div>
      </div>
    </NodeViewWrapper>
  );
}

/** Icon button; `target` names the block so repeated controls are distinguishable (WCAG 2.4.6). */
function IconBtn({ label, target, onClick, children, danger }: { label: string; target?: string; onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={target ? `${label}: ${target}` : label}
      title={label}
      onClick={onClick}
      className={cn(
        "grid size-7 place-items-center rounded-sm text-ink-muted transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring fine:hover:bg-ink/6 fine:hover:text-ink [&_svg]:size-3.5 [&_svg]:stroke-[1.5]",
        danger && "fine:hover:text-bad",
      )}
    >
      {children}
    </button>
  );
}

function ReqMeta({ data, set, id }: { data: Data; set: (p: Data) => void; id: (f: string) => string }) {
  const prov = (data.provenance ?? { kind: "inferred" }) as { kind: string; quote?: string; sourceRef?: string; note?: string };
  const traces = Array.isArray(data.traces) ? (data.traces as string[]) : [];
  const [tracesText, setTracesText] = useState(traces.join(", "));
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <F label="Priority" id={id("priority")}>
          <SelectIn id={id("priority")} value={String(data.priority ?? "should")} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} onChange={(v) => set({ priority: v })} />
        </F>
        <F label="Approach" id={id("class")}>
          <SelectIn
            id={id("class")}
            value={String(data.classification ?? "")}
            options={[{ value: "", label: "Not classified" }, ...CLASSIFICATIONS.map((c) => ({ value: c, label: CLASSIFICATION_LABEL[c] }))]}
            onChange={(v) => set({ classification: v || null })}
          />
        </F>
        <F label="Provenance" id={id("prov")}>
          <SelectIn
            id={id("prov")}
            value={prov.kind}
            options={PROVENANCE_KINDS.map((k) => ({ value: k, label: PROVENANCE_LABEL[k] }))}
            onChange={(v) => set({ provenance: v === "client_stated" ? { kind: v, quote: prov.quote ?? "", sourceRef: prov.sourceRef ?? "" } : { kind: v, note: prov.note ?? "" } })}
          />
        </F>
      </div>
      {prov.kind === "client_stated" ? (
        <div className="grid gap-3 border-l border-ink-muted pl-3 sm:grid-cols-[2fr_1fr]">
          <F label="Client's exact words" id={id("quote")} hint="Paste the verbatim quote. Required for client-stated items.">
            <AreaIn id={id("quote")} value={prov.quote ?? ""} onChange={(v) => set({ provenance: { ...prov, quote: v } })} placeholder="“Half our evening orders come through Foodpanda…”" />
          </F>
          <F label="Source" id={id("src")} hint="Call, email or file and date.">
            <TextIn id={id("src")} value={prov.sourceRef ?? ""} onChange={(v) => set({ provenance: { ...prov, sourceRef: v } })} placeholder="Call with owner, 2026-10-14" />
          </F>
        </div>
      ) : (
        <F label="Provenance note (optional)" id={id("pnote")}>
          <TextIn id={id("pnote")} value={prov.note ?? ""} onChange={(v) => set({ provenance: { ...prov, note: v } })} placeholder="Why we believe this is needed" />
        </F>
      )}
      <F label="Traces to (keys, comma separated)" id={id("traces")}>
        <TextIn
          id={id("traces")}
          mono
          value={tracesText}
          onChange={(v) => {
            setTracesText(v);
            set({ traces: v.split(/[,\s]+/).map((t) => t.trim().toUpperCase()).filter(Boolean).slice(0, 50) });
          }}
          placeholder="REQ-TABL-004"
        />
      </F>
    </>
  );
}

function Body({ type, data, set, id, str, env, blockId }: { type: AtomType; data: Data; set: (p: Data) => void; id: (f: string) => string; str: (k: string) => string; env: EditorEnv; blockId: string }) {
  switch (type) {
    case "callout": {
      const text = Array.isArray(data.content) ? (data.content as { text: string }[]).map((c) => c.text).join("") : "";
      return (
        <>
          <F label="Tone" id={id("tone")}>
            <SelectIn id={id("tone")} value={str("tone") || "note"} options={["note", "info", "warning", "decision"].map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) }))} onChange={(v) => set({ tone: v })} />
          </F>
          <F label="Text" id={id("text")}>
            <AreaIn id={id("text")} value={text} onChange={(v) => set({ content: v ? [{ text: v }] : [] })} />
          </F>
        </>
      );
    }
    case "requirement":
      return (
        <>
          <F label="Title" id={id("title")}>
            <TextIn id={id("title")} value={str("title")} onChange={(v) => set({ title: v })} placeholder="Split bills equally or by item" />
          </F>
          <F label="The system shall…" id={id("statement")}>
            <AreaIn id={id("statement")} rows={3} value={str("statement")} onChange={(v) => set({ statement: v })} />
          </F>
          <F label="Rationale (optional)" id={id("rationale")}>
            <TextIn id={id("rationale")} value={str("rationale")} onChange={(v) => set({ rationale: v })} />
          </F>
          <ReqMeta data={data} set={set} id={id} />
        </>
      );
    case "user_story": {
      const acs = (Array.isArray(data.acceptanceCriteria) ? data.acceptanceCriteria : []) as AcceptanceCriterion[];
      const setAc = (i: number, patch: Partial<AcceptanceCriterion>) => set({ acceptanceCriteria: acs.map((a, n) => (n === i ? { ...a, ...patch } : a)) });
      return (
        <>
          <F label="Title" id={id("title")}>
            <TextIn id={id("title")} value={str("title")} onChange={(v) => set({ title: v })} />
          </F>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="As a" id={id("asA")}>
              <TextIn id={id("asA")} value={str("asA")} onChange={(v) => set({ asA: v })} placeholder="cashier" />
            </F>
            <F label="I want" id={id("iWant")} className="sm:col-span-2">
              <TextIn id={id("iWant")} value={str("iWant")} onChange={(v) => set({ iWant: v })} />
            </F>
          </div>
          <F label="So that" id={id("soThat")}>
            <TextIn id={id("soThat")} value={str("soThat")} onChange={(v) => set({ soThat: v })} />
          </F>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-micro text-ink-muted">Acceptance criteria (cover happy, negative and boundary paths)</legend>
            {acs.map((ac, i) => (
              <div key={ac.id} className="grid gap-2 border-t border-line pt-2.5">
                <div className="flex items-center gap-2">
                  <span className="tabular text-micro text-ink">AC{i + 1}</span>
                  <select aria-label={`AC${i + 1} path`} className={cn(inputCls, "h-7 w-auto py-0 text-cell")} value={ac.kind} onChange={(e) => setAc(i, { kind: e.target.value as AcceptanceCriterion["kind"] })}>
                    {AC_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k[0].toUpperCase() + k.slice(1)} path
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ml-auto grid size-7 place-items-center rounded-sm text-ink-muted transition-colors duration-(--dur-ui) ease-out fine:hover:bg-ink/6 fine:hover:text-bad"
                    aria-label={`Remove AC${i + 1}`}
                    onClick={() => set({ acceptanceCriteria: acs.filter((_, n) => n !== i) })}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                {(["given", "when", "then"] as const).map((k) => (
                  <div key={k} className="grid grid-cols-[3.5rem_1fr] items-center gap-2">
                    <label htmlFor={id(`ac${i}${k}`)} className="text-micro text-ink-muted capitalize">
                      {k}
                    </label>
                    <TextIn id={id(`ac${i}${k}`)} value={ac[k]} onChange={(v) => setAc(i, { [k]: v })} />
                  </div>
                ))}
              </div>
            ))}
            <button
              type="button"
              onClick={() => set({ acceptanceCriteria: [...acs, { id: newId(), kind: acs.length === 0 ? "happy" : acs.length === 1 ? "negative" : "boundary", given: "", when: "", then: "" }] })}
              className="flex w-fit items-center gap-1.5 rounded-xs py-1 text-cell text-ink-muted underline-offset-[0.2em] transition-colors duration-(--dur-ui) ease-out fine:hover:text-ink fine:hover:underline"
            >
              <Plus className="size-3.5" /> Add criterion
            </button>
          </fieldset>
          <ReqMeta data={data} set={set} id={id} />
        </>
      );
    }
    case "nfr":
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <F label="Title" id={id("title")}>
              <TextIn id={id("title")} value={str("title")} onChange={(v) => set({ title: v })} />
            </F>
            <F label="Category" id={id("cat")}>
              <SelectIn id={id("cat")} value={str("category") || "performance"} options={NFR_CATEGORIES.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))} onChange={(v) => set({ category: v })} />
            </F>
          </div>
          <F label="Statement" id={id("statement")}>
            <AreaIn id={id("statement")} value={str("statement")} onChange={(v) => set({ statement: v })} />
          </F>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Metric (what is measured)" id={id("metric")}>
              <TextIn id={id("metric")} value={str("metric")} onChange={(v) => set({ metric: v })} placeholder="P95 response time of add-line-item" />
            </F>
            <F label="Threshold" id={id("threshold")}>
              <TextIn id={id("threshold")} value={str("threshold")} onChange={(v) => set({ threshold: v })} placeholder="≤ 120 ms" />
            </F>
            <F label="Condition" id={id("condition")}>
              <TextIn id={id("condition")} value={str("condition")} onChange={(v) => set({ condition: v })} placeholder="8 concurrent users on the LAN" />
            </F>
            <F label="Verification method" id={id("method")}>
              <TextIn id={id("method")} value={str("method")} onChange={(v) => set({ method: v })} placeholder="k6 load test in UAT, 3 runs" />
            </F>
          </div>
          <ReqMeta data={data} set={set} id={id} />
        </>
      );
    case "glossary_term":
      return (
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <F label="Term" id={id("term")} hint="Put an acronym in brackets: Kitchen Display System (KDS)">
            <TextIn id={id("term")} value={str("term")} onChange={(v) => set({ term: v })} />
          </F>
          <F label="Definition" id={id("def")}>
            <AreaIn id={id("def")} value={str("definition")} onChange={(v) => set({ definition: v })} />
          </F>
        </div>
      );
    case "assumption":
      return (
        <>
          <F label="Assumption" id={id("text")}>
            <AreaIn id={id("text")} value={str("text")} onChange={(v) => set({ text: v })} />
          </F>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Owner" id={id("owner")}>
              <TextIn id={id("owner")} value={str("owner")} onChange={(v) => set({ owner: v })} />
            </F>
            <F label="Validate by" id={id("validate")}>
              <TextIn id={id("validate")} value={str("validateBy")} onChange={(v) => set({ validateBy: v })} placeholder="Week 3" />
            </F>
          </div>
          <Check id={id("ack")} checked={Boolean(data.acknowledged)} onChange={(v) => set({ acknowledged: v })} label="Acknowledged by the team (required before baseline)" />
        </>
      );
    case "risk":
      return (
        <>
          <F label="Risk" id={id("text")}>
            <AreaIn id={id("text")} value={str("text")} onChange={(v) => set({ text: v })} />
          </F>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Likelihood" id={id("lk")}>
              <SelectIn id={id("lk")} value={str("likelihood") || "medium"} options={LEVELS.map((l) => ({ value: l, label: l[0].toUpperCase() + l.slice(1) }))} onChange={(v) => set({ likelihood: v })} />
            </F>
            <F label="Impact" id={id("im")}>
              <SelectIn id={id("im")} value={str("impact") || "medium"} options={LEVELS.map((l) => ({ value: l, label: l[0].toUpperCase() + l.slice(1) }))} onChange={(v) => set({ impact: v })} />
            </F>
            <F label="Owner" id={id("owner")}>
              <TextIn id={id("owner")} value={str("owner")} onChange={(v) => set({ owner: v })} />
            </F>
          </div>
          <F label="Mitigation" id={id("mit")}>
            <AreaIn id={id("mit")} value={str("mitigation")} onChange={(v) => set({ mitigation: v })} />
          </F>
        </>
      );
    case "open_question":
      return (
        <>
          <F label="Question" id={id("text")}>
            <AreaIn id={id("text")} value={str("text")} onChange={(v) => set({ text: v })} />
          </F>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Area" id={id("area")}>
              <TextIn id={id("area")} value={str("area")} onChange={(v) => set({ area: v })} />
            </F>
            <F label="Owner" id={id("owner")}>
              <TextIn id={id("owner")} value={str("owner")} onChange={(v) => set({ owner: v })} />
            </F>
            <F label="Status" id={id("status")}>
              <SelectIn
                id={id("status")}
                value={(str("status") || "open") as "open" | "answered" | "assumed"}
                options={[
                  { value: "open", label: "Open" },
                  { value: "answered", label: "Answered" },
                  { value: "assumed", label: "Assumed" },
                ]}
                onChange={(v) => set({ status: v })}
              />
            </F>
          </div>
          <Check id={id("blocking")} checked={Boolean(data.blocking)} onChange={(v) => set({ blocking: v })} label="Blocks baseline until answered" />
          <F label="Why it matters" id={id("why")}>
            <TextIn id={id("why")} value={str("whyItMatters")} onChange={(v) => set({ whyItMatters: v })} />
          </F>
          {str("status") !== "open" && (
            <F label={str("status") === "assumed" ? "Assumption made" : "Answer"} id={id("answer")}>
              <AreaIn id={id("answer")} value={str("answer")} onChange={(v) => set({ answer: v })} />
            </F>
          )}
        </>
      );
    case "image":
      return <ImageBody data={data} set={set} id={id} str={str} documentId={env.documentId} blockId={blockId} />;
    case "diagram":
      return (
        <>
          <F label="Mermaid source" id={id("src")} hint="Rendered as a diagram in exports; shown as source in the portal.">
            <AreaIn id={id("src")} rows={6} mono value={str("source")} onChange={(v) => set({ source: v })} />
          </F>
          <F label="Caption" id={id("cap")}>
            <TextIn id={id("cap")} value={str("caption")} onChange={(v) => set({ caption: v })} />
          </F>
        </>
      );
    case "pricing_ref":
      return (
        <>
          <p className="flex items-center gap-1.5 text-cell text-ink-muted">
            <Lock className="size-3.5" aria-hidden /> A placeholder only. Amounts live in the proposal&apos;s pricing and never in the document.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Label" id={id("label")}>
              <TextIn id={id("label")} value={str("label")} onChange={(v) => set({ label: v })} placeholder="Engagement price" />
            </F>
            <F label="Pricing option reference" id={id("opt")}>
              <TextIn id={id("opt")} mono value={str("optionId")} onChange={(v) => set({ optionId: v })} placeholder="core-v2-standard" />
            </F>
          </div>
        </>
      );
    case "page_break":
      return <p className="text-cell text-ink-muted">Starts a new page in PDF and Word exports.</p>;
  }
}

function ImageBody({ data, set, id, str, documentId }: { data: Data; set: (p: Data) => void; id: (f: string) => string; str: (k: string) => string; documentId: string; blockId: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileId = typeof data.fileId === "string" ? data.fileId : null;
  return (
    <>
      {fileId ? (
        // eslint-disable-next-line @next/next/no-img-element -- private, session-checked image
        <img src={`/api/files/${fileId}/avatar`} alt={str("alt")} className="max-h-64 w-fit rounded-xs border border-line object-contain" />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className={cn("flex h-[1.875rem] cursor-pointer items-center gap-2 rounded-sm border border-ink/25 px-3 text-cell text-ink transition-colors duration-(--dur-ui) ease-out fine:hover:border-ink", busy && "pointer-events-none opacity-45")}>
          {busy ? <Spinner /> : <ImageUp className="size-4" aria-hidden />}
          {fileId ? "Replace image" : "Upload image"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 8 * 1024 * 1024) {
                setErr("Images must be 8 MB or smaller.");
                return;
              }
              setBusy(true);
              setErr(null);
              const fd = new FormData();
              fd.set("documentId", documentId);
              fd.set("file", file);
              const r = await uploadImageAction(fd);
              setBusy(false);
              if (r.ok) set({ fileId: r.data.fileId, alt: str("alt") || file.name.replace(/\.[^.]+$/, "") });
              else setErr(r.error.message);
            }}
          />
        </label>
        <span className="text-cell text-ink-muted">PNG, JPEG, WebP or GIF, up to 8 MB. Stored privately.</span>
      </div>
      {err && (
        <p role="alert" className="text-cell text-bad">
          {err}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Alt text (describe the image)" id={id("alt")}>
          <TextIn id={id("alt")} value={str("alt")} onChange={(v) => set({ alt: v })} />
        </F>
        <F label="Caption" id={id("cap")}>
          <TextIn id={id("cap")} value={str("caption")} onChange={(v) => set({ caption: v })} />
        </F>
      </div>
    </>
  );
}
