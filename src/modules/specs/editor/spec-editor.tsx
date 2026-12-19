"use client";

import { SHEET_INK } from "../components/sheet-ink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { UniqueID } from "@tiptap/extension-unique-id";
import { Placeholder } from "@tiptap/extension-placeholder";
import {
  Bold,
  Code,
  Italic,
  Link2,
  List,
  ListOrdered,
  Plus,
  Redo2,
  Strikethrough,
  Undo2,
} from "lucide-react";
import { Save } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { EmptyState } from "@/components/shell/empty-state";
import { ErrorState } from "@/components/shell/error-state";
import { StateGlyph } from "@/components/shell/glyphs";
import { Section } from "@/components/shell/section";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { newId } from "@/platform/ids";
import { CLASSIFICATIONS, CLASSIFICATION_LABEL, HEADING_ROLES, HEADING_ROLE_LABEL, isRequirementLike, specBodySchema, type Block } from "../model/blocks";
import { evaluateGates, type GateReport } from "../model/gates";
import { canonicalJson } from "../model/canonical";
import { blockText } from "../model/text";
import type { ActionError, ActionResult } from "@/platform/http/result";
import { GateList } from "../components/dialogs";
import { blocksToDoc, docToBlocks, type AtomType } from "./convert";
import { defaultData } from "./defaults";
import { EditorEnvContext, KwAttributes, SpecBlockNode, TOP_LEVEL_TYPES } from "./nodes";

// ---------------------------------------------------------------- insert menu items

interface InsertItem {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  group: "Text" | "Requirements" | "Context" | "Media";
  run: (editor: Editor) => void;
  pricing?: boolean;
}

function atom(type: AtomType) {
  return (editor: Editor) => {
    editor
      .chain()
      .focus()
      .insertContent([{ type: "specBlock", attrs: { blockType: type, data: defaultData(type), blockId: newId() } }, { type: "paragraph" }])
      .run();
  };
}

const ITEMS: InsertItem[] = [
  { id: "p", label: "Text", hint: "Plain paragraph", keywords: "paragraph text", group: "Text", run: (e) => e.chain().focus().setParagraph().run() },
  { id: "h1", label: "Section heading", hint: "Level 1", keywords: "heading h1 section title", group: "Text", run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: "h2", label: "Subheading", hint: "Level 2", keywords: "heading h2 subsection", group: "Text", run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: "h3", label: "Minor heading", hint: "Level 3", keywords: "heading h3", group: "Text", run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: "ul", label: "Bulleted list", hint: "Unordered items", keywords: "list bullet ul", group: "Text", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "ol", label: "Numbered list", hint: "Ordered steps", keywords: "list numbered ordered ol steps", group: "Text", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "table", label: "Table", hint: "3 × 3 with header row", keywords: "table grid", group: "Text", run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "callout", label: "Callout", hint: "Note, warning or decision", keywords: "callout note warning decision", group: "Text", run: atom("callout") },
  { id: "req", label: "Requirement", hint: "Gets a REQ key on save", keywords: "requirement functional req shall", group: "Requirements", run: atom("requirement") },
  { id: "story", label: "User story", hint: "With Given / When / Then", keywords: "user story us acceptance criteria given when then", group: "Requirements", run: atom("user_story") },
  { id: "nfr", label: "Non-functional requirement", hint: "Metric, threshold, method", keywords: "nfr non functional performance security", group: "Requirements", run: atom("nfr") },
  { id: "term", label: "Glossary term", hint: "Defines a term or acronym", keywords: "glossary term definition acronym", group: "Context", run: atom("glossary_term") },
  { id: "assumption", label: "Assumption", hint: "Must be acknowledged", keywords: "assumption constraint dependency", group: "Context", run: atom("assumption") },
  { id: "risk", label: "Risk", hint: "Likelihood, impact, mitigation", keywords: "risk", group: "Context", run: atom("risk") },
  { id: "question", label: "Open question", hint: "Can stop the draft being agreed", keywords: "open question unknown clarify", group: "Context", run: atom("open_question") },
  { id: "image", label: "Image", hint: "Upload privately", keywords: "image picture screenshot", group: "Media", run: atom("image") },
  { id: "diagram", label: "Diagram", hint: "Mermaid source", keywords: "diagram mermaid flowchart", group: "Media", run: atom("diagram") },
  { id: "break", label: "Page break", hint: "For PDF and Word", keywords: "page break", group: "Media", run: atom("page_break") },
  { id: "pricing", label: "Pricing reference", hint: "Placeholder; no amounts", keywords: "pricing price reference", group: "Media", run: atom("pricing_ref"), pricing: true },
];

// ---------------------------------------------------------------- save state

interface SavedDraft {
  rev: number;
  blocks: Block[];
  contentHash: string;
  updatedAt: string;
  gates: GateReport;
}

/** Autosave goes through a route handler (no server-action body cap for large specs). */
async function putDraft(documentId: string, rev: number, blocks: Block[]): Promise<ActionResult<SavedDraft>> {
  const res = await fetch(`/api/specs/documents/${documentId}/draft`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rev, blocks }),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { data?: SavedDraft; error?: ActionError } | null;
  if (res.ok && json?.data) return { ok: true, data: json.data };
  return { ok: false, error: json?.error ?? { code: "INTERNAL", message: `Saving failed (${res.status}). Your edits are kept here.` } };
}

type SaveState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "invalid"; count: number }
  | { kind: "conflict"; message: string }
  | { kind: "error"; message: string };

function issuesFromZod(blocks: Block[] | unknown[], issues: { path: PropertyKey[]; message: string }[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const i of issues) {
    const idx = i.path[0] === "blocks" && typeof i.path[1] === "number" ? i.path[1] : -1;
    const b = blocks[idx] as { id?: string } | undefined;
    const key = b?.id ?? "_";
    const field = i.path.slice(2).filter((p) => typeof p === "string").join(" ");
    const list = map.get(key) ?? [];
    list.push(field ? `${field.replace(/([A-Z])/g, " $1").toLowerCase()}: ${i.message}` : i.message);
    map.set(key, list);
  }
  return map;
}

function issuesFromFieldErrors(blocks: unknown[], fieldErrors: Record<string, string[]>): Map<string, string[]> {
  return issuesFromZod(
    blocks,
    Object.entries(fieldErrors).flatMap(([k, msgs]) => msgs.map((m) => ({ path: k.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p)), message: m }))),
  );
}

// ---------------------------------------------------------------- component

export function SpecEditor({
  documentId,
  initialBlocks,
  initialRev,
  canViewPricing,
  readHref,
  lockedReason,
  kicker,
}: {
  documentId: string;
  initialBlocks: Block[];
  initialRev: number;
  canViewPricing: boolean;
  readHref: string;
  lockedReason: string | null;
  /** The sheet's ruled kicker line ("The company · for {client}" | "Working draft · {date}"). */
  kicker?: { left?: string; right?: string };
}) {
  const revRef = useRef(initialRev);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const dirtyRef = useRef(false);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [issues, setIssues] = useState<Map<string, string[]>>(new Map());
  const [gates, setGates] = useState<GateReport>(() => evaluateGates(initialBlocks));
  const [slash, setSlash] = useState<{ query: string; index: number; top: number; left: number } | null>(null);
  const slashRef = useRef(slash);
  useEffect(() => {
    slashRef.current = slash;
  }, [slash]);
  const editable = !lockedReason;

  const items = useMemo(() => ITEMS.filter((i) => !i.pricing || canViewPricing), [canViewPricing]);
  const filtered = useMemo(() => {
    if (!slash) return [];
    const q = slash.query.toLowerCase();
    return items.filter((i) => !q || i.label.toLowerCase().includes(q) || i.keywords.includes(q));
  }, [slash, items]);
  const filteredRef = useRef(filtered);
  useEffect(() => {
    filteredRef.current = filtered;
  }, [filtered]);
  const doSaveRef = useRef<(editor: Editor) => Promise<void>>(async () => undefined);
  /** Canonical JSON of what the server last confirmed; identical content is never re-sent. */
  const syncedRef = useRef<string | null>(null);
  /** False until the editor has finished mounting; transactions before that are not edits. */
  const readyRef = useRef(false);

  const doSave = useCallback(async (editor: Editor) => {
    if (savingRef.current) {
      dirtyRef.current = true;
      return;
    }
    const blocks = docToBlocks(editor.getJSON());
    syncedRef.current ??= canonicalJson(initialBlocks);
    const json = canonicalJson(blocks);
    if (json === syncedRef.current) {
      setIssues(new Map());
      setSave((s) => (s.kind === "dirty" ? { kind: "idle" } : s));
      return;
    }
    const local = specBodySchema.safeParse({ blocks });
    if (!local.success) {
      const map = issuesFromZod(blocks, local.error.issues);
      setIssues(map);
      setSave({ kind: "invalid", count: local.error.issues.length });
      setGates(evaluateGates(blocks));
      return;
    }
    savingRef.current = true;
    dirtyRef.current = false;
    setSave({ kind: "saving" });
    let r: ActionResult<SavedDraft>;
    try {
      r = await putDraft(documentId, revRef.current, blocks);
    } catch {
      r = { ok: false, error: { code: "INTERNAL", message: "Could not reach the server. Your edits are kept here; saving will retry." } };
    }
    savingRef.current = false;
    if (!r.ok) {
      if (r.error.code === "CONFLICT") setSave({ kind: "conflict", message: r.error.message });
      else if (r.error.code === "VALIDATION" && r.error.fieldErrors) {
        setIssues(issuesFromFieldErrors(blocks, r.error.fieldErrors));
        setSave({ kind: "invalid", count: Object.keys(r.error.fieldErrors).length });
      } else setSave({ kind: "error", message: r.error.message });
      return;
    }
    revRef.current = r.data.rev;
    syncedRef.current = canonicalJson(r.data.blocks);
    setIssues(new Map());
    setGates(r.data.gates);
    // pick up server-allocated keys without triggering another save
    const keys = new Map(r.data.blocks.filter(isRequirementLike).map((b) => [b.id, b.reqKey]));
    const tr = editor.state.tr;
    let changed = false;
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name !== "specBlock") return;
      const key = keys.get(String(node.attrs.blockId));
      const data = node.attrs.data as { reqKey?: string | null };
      if (key && data.reqKey !== key) {
        tr.setNodeMarkup(offset, undefined, { ...node.attrs, data: { ...data, reqKey: key } });
        changed = true;
      }
    });
    if (changed) {
      tr.setMeta("kwServerSync", true).setMeta("addToHistory", false);
      editor.view.dispatch(tr);
    }
    setSave({ kind: "saved", at: new Date() });
    if (dirtyRef.current) {
      dirtyRef.current = false;
      timer.current = setTimeout(() => void doSaveRef.current(editor), 400);
    }
  }, [documentId, initialBlocks]);
  useEffect(() => {
    doSaveRef.current = doSave;
  }, [doSave]);

  const updateSlash = (editor: Editor) => {
    const { selection } = editor.state;
    const { $from, empty } = selection;
    if (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph") return setSlash(null);
    const text = $from.parent.textContent;
    if (!text.startsWith("/") || $from.parentOffset !== text.length || text.length > 40) return setSlash(null);
    const coords = editor.view.coordsAtPos($from.pos);
    setSlash((s) => ({ query: text.slice(1), index: s && s.query === text.slice(1) ? s.index : 0, top: coords.bottom + 6, left: coords.left }));
  };

  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    immediatelyRender: false,
    editable,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        blockquote: false,
        horizontalRule: false,
        hardBreak: false,
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"], HTMLAttributes: { rel: "noopener noreferrer nofollow" } },
      }),
      TableKit.configure({ table: { resizable: false } }),
      UniqueID.configure({ types: TOP_LEVEL_TYPES, attributeName: "blockId", generateID: () => newId() }),
      KwAttributes,
      SpecBlockNode,
      Placeholder.configure({ placeholder: ({ node }) => (node.type.name === "heading" ? "Section title" : "Type / to insert a requirement, story, table…"), showOnlyCurrent: true }),
    ],
    content: blocksToDoc(initialBlocks),
    editorProps: {
      attributes: { class: "kw-spec-editor outline-none", "aria-label": "Specification editor" },
      handleKeyDown: (view, event) => {
        const s = slashRef.current;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (timer.current) clearTimeout(timer.current);
          if (editorRef.current) void doSaveRef.current(editorRef.current);
          return true;
        }
        if (!s) return false;
        const list = filteredRef.current;
        if (event.key === "ArrowDown") {
          setSlash({ ...s, index: (s.index + 1) % Math.max(list.length, 1) });
          return true;
        }
        if (event.key === "ArrowUp") {
          setSlash({ ...s, index: (s.index - 1 + Math.max(list.length, 1)) % Math.max(list.length, 1) });
          return true;
        }
        if (event.key === "Escape") {
          setSlash(null);
          return true;
        }
        if ((event.key === "Enter" || event.key === "Tab") && list[s.index]) {
          event.preventDefault();
          if (editorRef.current) choose(editorRef.current, list[s.index]);
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
      // Opening the editor is never an edit: mount-time normalisation (UniqueID, schema fixes)
      // runs synchronously during creation, so take the settled doc as the saved baseline.
      setTimeout(() => {
        if (editor.isDestroyed) return;
        syncedRef.current ??= canonicalJson(docToBlocks(editor.getJSON()));
        readyRef.current = true;
      }, 0);
    },
    onUpdate: ({ editor, transaction }) => {
      updateSlash(editor);
      if (!readyRef.current || !transaction.docChanged || transaction.getMeta("kwServerSync")) return;
      if (canonicalJson(docToBlocks(editor.getJSON())) === (syncedRef.current ?? canonicalJson(initialBlocks))) {
        // Back to what the server has (e.g. typed then undone): nothing to save.
        if (timer.current) clearTimeout(timer.current);
        setSave((s) => (s.kind === "dirty" ? { kind: "idle" } : s));
        return;
      }
      setSave({ kind: "dirty" });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void doSaveRef.current(editor), 1200);
    },
    onSelectionUpdate: ({ editor }) => updateSlash(editor),
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  const choose = (ed: Editor, item: InsertItem) => {
    const { $from } = ed.state.selection;
    if ($from.parent.textContent.startsWith("/")) {
      ed.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run();
    }
    item.run(ed);
    setSlash(null);
  };

  // warn before leaving with unsaved edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (save.kind === "dirty" || save.kind === "saving" || save.kind === "invalid" || save.kind === "error") {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [save.kind]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const jump = (blockId: string) => {
    const el = document.querySelector<HTMLElement>(`[data-block-id="${blockId}"], [data-blockid="${blockId}"], [data-blockId="${blockId}"]`);
    if (!el) return;
    // An explicit JS scroll behaviour is not covered by the global reduced-motion CSS.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    // Take keyboard and screen-reader users to the block they asked for (WCAG 2.4.3).
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  };

  const env = useMemo(() => ({ documentId, canViewPricing, issues }), [documentId, canViewPricing, issues]);
  // Phones (DIRECTION.md §10): the bar's raised node saves now.
  useMobileNode(
    editable
      ? {
          label: "Save now",
          icon: Save,
          when: ["engine"],
          onSelect: () => {
            if (editorRef.current) void doSaveRef.current(editorRef.current);
          },
        }
      : null,
  );
  const issueList = [...issues.entries()];

  if (lockedReason) {
    return (
      <EmptyState
        piece="lower"
        title="This draft is locked."
        description={lockedReason}
        action={
          <Button asChild variant="outline">
            <Link href={readHref}>Read the document</Link>
          </Button>
        }
        secondaryAction={
          <Button asChild variant="quiet">
            <Link href={`${readHref}/changes`}>Change requests</Link>
          </Button>
        }
      />
    );
  }

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_17.5rem]">
        <div className="min-w-0">
          {editor && <Toolbar editor={editor} items={items} onInsert={(i) => choose(editor, i)} />}
          {save.kind === "conflict" && (
            <div className="mt-3">
              <ErrorState inline title="Not saved" description={save.message} onRetry={() => window.location.reload()} />
            </div>
          )}
          {issueList.length > 0 && (
            <div role="alert" className="mt-3 flex items-start gap-2 text-cell">
              <StateGlyph shape="slash" color="bad" size={8} className="mt-1.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-bad">Fix these before the draft can save</p>
                <ul className="mt-0.5 space-y-0.5 text-ink-muted">
                  {issueList.slice(0, 8).map(([id, msgs]) => (
                    <li key={id}>
                      <button type="button" className="rounded-xs text-left underline-offset-[0.2em] fine:hover:text-ink fine:hover:underline" onClick={() => jump(id)}>
                        {msgs[0]}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          <div data-tour="spec-editor.sheet" className={cn("sheet kw-settle kw-settle--sheet relative mt-4 px-5 py-6 md:px-11 md:py-12", PROSE, SHEET_INK)} style={{ "--i": 1 } as React.CSSProperties} aria-busy={!editor || undefined}>
            {kicker && (
              <div className="sheet__kicker mb-7">
                <span className="min-w-0 truncate">{kicker.left}</span>
                <span className="tabular shrink-0">{kicker.right}</span>
              </div>
            )}
            <EditorContent editor={editor} />
            {!editor && (
              <div className="flex items-center gap-2 text-body text-ink-muted">
                <Spinner /> Opening the draft…
              </div>
            )}
          </div>
          {slash && filtered.length > 0 && (
            <div
              role="listbox"
              aria-label="Insert block"
              className="fixed z-50 max-h-80 w-72 overflow-y-auto rounded-md border border-line-strong bg-slab p-1 shadow-lift"
              style={{ top: Math.min(slash.top, window.innerHeight - 330), left: Math.min(slash.left, window.innerWidth - 300) }}
            >
              {filtered.map((it, i) => (
                <button
                  key={it.id}
                  type="button"
                  role="option"
                  aria-selected={i === slash.index}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (editor) choose(editor, it);
                  }}
                  className={cn("flex w-full flex-col rounded-sm px-2.5 py-1.5 text-left", i === slash.index ? "bg-slab-2" : "fine:hover:bg-slab-2")}
                >
                  <span className="text-ui text-ink">{it.label}</span>
                  <span className="text-cell text-ink-muted">{it.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="space-y-5 xl:sticky xl:top-20 xl:self-start" aria-label="Ready to agree" data-tour="spec-editor.checks">
          <Section
            title="Ready to agree"
            description={gates.passed ? "Every check passes." : `${gates.failing} check${gates.failing === 1 ? "" : "s"} need${gates.failing === 1 ? "s" : ""} a fix.`}
            index={2}
            contentClassName="pt-0"
          >
            <GateList check={{ gates }} onJump={jump} />
          </Section>
          <div className="text-cell text-ink-muted">
            <p className="text-ink">How the editor works</p>
            <ul className="mt-1.5 space-y-1.5">
              <li>
                Type <Kbd>/</Kbd> on an empty line to insert any block.
              </li>
              <li>Keys like REQ-TABL-012 are allocated when the draft saves and never change.</li>
              <li>Withdraw a keyed requirement instead of deleting it; the key stays in the history.</li>
              <li>
                Edits save on their own; <Kbd>⌘</Kbd> <Kbd>S</Kbd> saves now.
              </li>
            </ul>
          </div>
        </aside>
      </div>
      <StickyActionBar state={<SaveIndicator save={save} gates={gates} />}>
            <Button variant="quiet" asChild>
              <Link href={readHref}>Read</Link>
            </Button>
            <Button variant="node" className="hidden md:inline-flex" aria-disabled={save.kind === "saving" || undefined} onClick={() => editor && save.kind !== "saving" && void doSave(editor)}>
              {save.kind === "saving" && <Spinner />}
              Save now
              <KbdGroup>
                <Kbd>⌘</Kbd>
                <Kbd>S</Kbd>
              </KbdGroup>
            </Button>
      </StickyActionBar>
    </EditorEnvContext.Provider>
  );
}

// ---------------------------------------------------------------- editor typography

const PROSE = [
  "[&_.ProseMirror]:min-h-[55vh] [&_.ProseMirror]:text-read [&_.ProseMirror]:text-ink [&_.ProseMirror]:outline-none",
  "[&_.ProseMirror_h1]:mt-9 [&_.ProseMirror_h1]:mb-2.5 [&_.ProseMirror_h1]:kw-head [&_.ProseMirror_h1]:text-[1.625rem]",
  "[&_.ProseMirror_h2]:mt-7 [&_.ProseMirror_h2]:mb-1.5 [&_.ProseMirror_h2]:kw-sub [&_.ProseMirror_h2]:text-[1.125rem]",
  "[&_.ProseMirror_h3]:mt-5 [&_.ProseMirror_h3]:mb-1 [&_.ProseMirror_h3]:kw-sub [&_.ProseMirror_h3]:text-[1rem]",
  "[&_.ProseMirror>*:first-child]:mt-0 [&_.ProseMirror_p]:my-3 [&_.ProseMirror_p]:max-w-[66ch]",
  "[&_.ProseMirror_ul]:my-3 [&_.ProseMirror_ul]:max-w-[66ch] [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-6 [&_.ProseMirror_ol]:my-3 [&_.ProseMirror_ol]:max-w-[66ch] [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-6 [&_.ProseMirror_li]:pl-1 [&_.ProseMirror_li_p]:my-1 [&_.ProseMirror_li]:marker:text-ink-muted",
  "[&_.ProseMirror_table]:my-4 [&_.ProseMirror_table]:w-full [&_.ProseMirror_table]:border-collapse [&_.ProseMirror_table]:text-cell",
  "[&_.ProseMirror_td]:border-b [&_.ProseMirror_td]:border-line [&_.ProseMirror_td]:py-2 [&_.ProseMirror_td]:pr-4 [&_.ProseMirror_td]:align-top [&_.ProseMirror_th]:border-b [&_.ProseMirror_th]:border-line-strong [&_.ProseMirror_th]:py-2 [&_.ProseMirror_th]:pr-4 [&_.ProseMirror_th]:text-left [&_.ProseMirror_th]:text-micro [&_.ProseMirror_th]:text-ink-muted",
  "[&_.ProseMirror_td_p]:my-0 [&_.ProseMirror_th_p]:my-0 [&_.selectedCell]:bg-ink/8",
  "[&_.ProseMirror_code]:rounded-xs [&_.ProseMirror_code]:bg-ink/8 [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:font-sans [&_.ProseMirror_code]:text-[0.9375em]",
  "[&_.ProseMirror_a]:text-ink [&_.ProseMirror_a]:underline [&_.ProseMirror_a]:underline-offset-[0.2em] [&_.ProseMirror_a]:decoration-line-strong",
  "[&_.is-empty]:before:pointer-events-none [&_.is-empty]:before:float-left [&_.is-empty]:before:h-0 [&_.is-empty]:before:text-ink-muted [&_.is-empty]:before:content-[attr(data-placeholder)]",
  "[&_.ProseMirror-selectednode]:outline-none",
].join(" ");

// ---------------------------------------------------------------- toolbar

function SaveIndicator({ save, gates }: { save: SaveState; gates: GateReport }) {
  const bad = save.kind === "invalid" || save.kind === "error" || save.kind === "conflict";
  const text =
    save.kind === "saving"
      ? "Saving…"
      : save.kind === "saved"
        ? `Draft saved ${save.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
        : save.kind === "dirty"
          ? "Unsaved changes · saving shortly"
          : save.kind === "invalid"
            ? "Not saved · fix the marked blocks"
            : save.kind === "conflict"
              ? "Not saved · a newer version is on the server"
              : save.kind === "error"
                ? save.message
                : "All changes saved";
  const readiness = gates.passed ? "every check passes" : `${gates.failing} check${gates.failing === 1 ? "" : "s"} to fix`;
  return (
    <span className="flex items-center gap-1.5">
      {save.kind === "saving" ? (
        <Spinner className="size-3" />
      ) : (
        <StateGlyph shape={bad ? "slash" : save.kind === "dirty" ? "half" : "tick"} color={bad ? "bad" : save.kind === "dirty" ? "warn" : "ok"} size={bad || save.kind === "dirty" ? 8 : 10} />
      )}
      <span className={cn(bad && "text-bad")}>{text}</span>
      <span aria-hidden>·</span>
      <span>{readiness}</span>
    </span>
  );
}

function TB({ label, active, onClick, children, disabled }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "grid size-[1.875rem] place-items-center rounded-sm text-ink-muted transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-45 fine:hover:bg-wash fine:hover:text-ink [&_svg]:size-4 [&_svg]:stroke-[1.5]",
        active && "bg-slab-2 text-ink",
      )}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor, items, onInsert }: { editor: Editor; items: InsertItem[]; onInsert: (i: InsertItem) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      heading: e.isActive("heading"),
      level: (e.getAttributes("heading").level as number | undefined) ?? 0,
      role: (e.getAttributes("heading").role as string | undefined) ?? "none",
      classification: (e.getAttributes("heading").classification as string | null | undefined) ?? "",
      table: e.isActive("table"),
      caption: (e.getAttributes("table").caption as string | undefined) ?? "",
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const [href, setHref] = useState("");
  const groups = ["Text", "Requirements", "Context", "Media"] as const;
  const selectCls = "h-[1.875rem] rounded-sm border border-control-line bg-slab-2 px-2 text-cell text-ink outline-none focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

  return (
    <div className="sticky top-(--topbar-h) z-20 -mx-4 flex flex-wrap items-center gap-1 border-b border-line bg-ground/92 px-4 py-1.5 backdrop-blur-[10px] md:-mx-1 md:px-1" role="toolbar" aria-label="Formatting" data-tour="spec-editor.toolbar">
      <select
        aria-label="Block style"
        className={selectCls}
        value={s.heading ? `h${s.level}` : "p"}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") editor.chain().focus().setParagraph().run();
          else editor.chain().focus().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">Text</option>
        <option value="h1">Section heading</option>
        <option value="h2">Subheading</option>
        <option value="h3">Minor heading</option>
      </select>
      <span className="mx-1 h-5 w-px bg-line" aria-hidden />
      <TB label="Bold" active={s.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold />
      </TB>
      <TB label="Italic" active={s.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic />
      </TB>
      <TB label="Strikethrough" active={s.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough />
      </TB>
      <TB label="Inline code" active={s.code} onClick={() => editor.chain().focus().toggleCode().run()}>
        <Code />
      </TB>
      <Popover onOpenChange={(o) => o && setHref((editor.getAttributes("link").href as string | undefined) ?? "")}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Link"
            title="Link"
            aria-pressed={s.link}
            onMouseDown={(e) => e.preventDefault()}
            className={cn("grid size-[1.875rem] place-items-center rounded-sm text-ink-muted transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring fine:hover:bg-wash fine:hover:text-ink [&_svg]:size-4 [&_svg]:stroke-[1.5]", s.link && "bg-slab-2 text-ink")}
          >
            <Link2 />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-80">
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = href.trim();
              if (!v) editor.chain().focus().extendMarkRange("link").unsetLink().run();
              else if (/^(https?:\/\/|mailto:)/i.test(v)) editor.chain().focus().extendMarkRange("link").setLink({ href: v }).run();
            }}
          >
            <label htmlFor="kw-link" className="text-ui text-ink">
              Link address
            </label>
            <Input id="kw-link" value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://" />
            <p className="text-cell text-ink-muted">http, https or mailto only. Leave empty to remove the link.</p>
            <Button type="submit" size="sm" variant="outline">
              Apply
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      <span className="mx-1 h-5 w-px bg-line" aria-hidden />
      <TB label="Bulleted list" active={s.bullet} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List />
      </TB>
      <TB label="Numbered list" active={s.ordered} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered />
      </TB>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="ml-1">
            <Plus data-icon="inline-start" /> Insert
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[70dvh] w-64 overflow-y-auto">
          {groups.map((g, gi) => (
            <div key={g}>
              {gi > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-micro text-ink-muted">{g}</DropdownMenuLabel>
              {items
                .filter((i) => i.group === g)
                .map((i) => (
                  <DropdownMenuItem key={i.id} onSelect={() => onInsert(i)} className="flex flex-col items-start gap-0">
                    <span>{i.label}</span>
                    <span className="text-cell text-ink-muted">{i.hint}</span>
                  </DropdownMenuItem>
                ))}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="mx-1 h-5 w-px bg-line" aria-hidden />
      <TB label="Undo" disabled={!s.canUndo} onClick={() => editor.chain().focus().undo().run()}>
        <Undo2 />
      </TB>
      <TB label="Redo" disabled={!s.canRedo} onClick={() => editor.chain().focus().redo().run()}>
        <Redo2 />
      </TB>

      {s.heading && (
        <div className="flex w-full flex-wrap items-center gap-2 border-t border-line pt-1.5">
          <label className="text-cell text-ink-muted" htmlFor="kw-role">
            Section type
          </label>
          <select id="kw-role" className={selectCls} value={s.role} onChange={(e) => editor.chain().focus().updateAttributes("heading", { role: e.target.value }).run()}>
            {HEADING_ROLES.map((r) => (
              <option key={r} value={r}>
                {HEADING_ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <label className="text-cell text-ink-muted" htmlFor="kw-class">
            Approach
          </label>
          <select
            id="kw-class"
            className={selectCls}
            value={s.classification ?? ""}
            onChange={(e) => editor.chain().focus().updateAttributes("heading", { classification: e.target.value || null }).run()}
          >
            <option value="">Not classified</option>
            {CLASSIFICATIONS.map((c) => (
              <option key={c} value={c}>
                {CLASSIFICATION_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
      )}
      {s.table && (
        <div className="flex w-full flex-wrap items-center gap-2 border-t border-line pt-1.5">
          <label className="text-cell text-ink-muted" htmlFor="kw-caption">
            Caption
          </label>
          <input
            id="kw-caption"
            className={cn(selectCls, "w-56")}
            value={s.caption}
            onChange={(e) => editor.chain().updateAttributes("table", { caption: e.target.value }).run()}
            placeholder="What this table shows"
          />
          <Button variant="quiet" size="sm" onClick={() => editor.chain().focus().addRowAfter().run()}>
            Add row
          </Button>
          <Button variant="quiet" size="sm" onClick={() => editor.chain().focus().addColumnAfter().run()}>
            Add column
          </Button>
          <Button variant="quiet" size="sm" onClick={() => editor.chain().focus().deleteRow().run()}>
            Delete row
          </Button>
          <Button variant="quiet" size="sm" onClick={() => editor.chain().focus().deleteColumn().run()}>
            Delete column
          </Button>
          <Button variant="quiet" size="sm" onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
            Toggle header row
          </Button>
          <Button variant="quiet" size="sm" className="text-bad" onClick={() => editor.chain().focus().deleteTable().run()}>
            Delete table
          </Button>
        </div>
      )}
    </div>
  );
}

/** Plain-text label for a block (used in errors). */
export function blockLabel(b: Block) {
  if (isRequirementLike(b)) return `${b.reqKey ?? "New"} ${b.title}`;
  return blockText(b).split("\n")[0].slice(0, 60);
}
