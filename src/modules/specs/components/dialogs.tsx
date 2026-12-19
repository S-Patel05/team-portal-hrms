"use client";

import { versionWord } from "./words";
import { cloneElement, isValidElement, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Plus } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { StateGlyph } from "@/components/shell/glyphs";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  assignReviewAction,
  baselineAction,
  checkBaselineAction,
  createDocumentAction,
  duplicateDocumentAction,
  saveVersionAction,
} from "../actions";
import type { PersonOption } from "../model/dto";
import type { BaselineCheck } from "../service";
import { useAction } from "./use-action";

export function FormError({ message, id }: { message?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-cell text-destructive">
      {message}
    </p>
  );
}

/**
 * Label + control + hint/error. The control is tied to its hint or error programmatically
 * (aria-describedby, aria-invalid), so re-focusing a field announces its error (WCAG 1.3.1, 3.3.1).
 */
export function FieldRow({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  const hintId = `${htmlFor}-hint`;
  const errorId = `${htmlFor}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;
  const control =
    isValidElement<{ "aria-invalid"?: boolean; "aria-describedby"?: string }>(children) && typeof children.type !== "symbol"
      ? cloneElement(children, {
          "aria-invalid": children.props["aria-invalid"] ?? (error ? true : undefined),
          "aria-describedby": [...new Set([...(children.props["aria-describedby"]?.split(" ") ?? []), describedBy].filter(Boolean))].join(" ") || undefined,
        })
      : children;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {control}
      {hint && !error && (
        <p id={hintId} className="text-cell text-ink-muted">
          {hint}
        </p>
      )}
      <FormError message={error} id={errorId} />
    </div>
  );
}

// ------------------------------------------------------------------ save version

export function SaveVersionDialog({ documentId, nextLabel, trigger }: { documentId: string; nextLabel: string; trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(saveVersionAction, { documentId, note }, { success: (d) => `${versionWord(d.label, true)} saved` });
            if (r.ok) {
              setOpen(false);
              setNote("");
            }
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Save the draft as {versionWord(nextLabel)}</DialogTitle>
            <DialogDescription>A saved version never changes. You can compare any two versions later.</DialogDescription>
          </DialogHeader>
          <FieldRow label="What changed (optional)" htmlFor="version-note">
            <Textarea id="version-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} placeholder="Addressed review feedback on the POS module" />
          </FieldRow>
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner />}Save {nextLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ gates list

export function GateList({ check, onJump }: { check: Pick<BaselineCheck, "gates">; onJump?: (blockId: string) => void }) {
  return (
    <ul className="border-t border-line">
      {check.gates.gates.map((g) => (
        <li key={g.id} className="border-b border-line py-2.5">
          <div className="flex items-start gap-2.5">
            <StateGlyph shape={g.passed ? "tick" : "slash"} color={g.passed ? "ok" : "bad"} size={g.passed ? 10 : 8} className="mt-1.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-body text-ink">
                {g.title}
                <span className="sr-only">{g.passed ? ": passes" : ": fails"}</span>
              </p>
              {!g.passed && (
                <ul className="mt-1 space-y-0.5 text-cell text-ink-muted">
                  {g.issues.slice(0, 6).map((i, idx) => (
                    <li key={idx}>
                      {i.blockId && onJump ? (
                        <button type="button" className="rounded-xs text-left underline-offset-[0.2em] fine:hover:text-ink fine:hover:underline" onClick={() => onJump(i.blockId!)}>
                          {i.label}
                        </button>
                      ) : (
                        i.label
                      )}
                    </li>
                  ))}
                  {g.issues.length > 6 && <li>and {g.issues.length - 6} more</li>}
                </ul>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ baseline

export function BaselineDialog({
  documentId,
  options,
  trigger,
}: {
  documentId: string;
  /** "draft" plus saved versions. */
  options: { ref: string; label: string }[];
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [ref, setRef] = useState(options[0]?.ref ?? "draft");
  const [check, setCheck] = useState<BaselineCheck | null>(null);
  const [ack, setAck] = useState(false);
  const { run, pending } = useAction();
  const checker = useAction();

  const load = async (r: string) => {
    setCheck(null);
    setAck(false);
    const res = await checker.run(checkBaselineAction, { documentId, ref: r }, { refresh: false });
    if (res.ok) setCheck(res.data);
  };

  const needsAck = (check?.priceWarnings.length ?? 0) > 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) void load(ref);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Mark a version as agreed</DialogTitle>
          <DialogDescription>The agreed version is what the client signed off. After this, every change needs an approved change request.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <FieldRow label="Version to agree" htmlFor="baseline-ref">
            <Select
              value={ref}
              onValueChange={(v) => {
                setRef(v);
                void load(v);
              }}
            >
              <SelectTrigger id="baseline-ref" className="w-full">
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
          </FieldRow>
          {!check ? (
            <div className="flex items-center gap-2 py-6 text-sm text-ink-muted" aria-live="polite">
              <Spinner /> Checking the draft is ready…
            </div>
          ) : (
            <>
              <div aria-live="polite">
                <p className="mb-2 text-cell font-medium">
                  {check.gates.passed ? "Every readiness check passes." : `${check.gates.failing} of ${check.gates.gates.length} readiness checks need a fix.`}
                </p>
                <GateList check={check} />
              </div>
              {needsAck && (
                <div className="border-y border-line py-3 text-cell">
                  <p className="flex items-center gap-2 font-medium text-warn">
                    <StateGlyph shape="half" color="warn" size={8} /> Possible prices in the text
                  </p>
                  <ul className="mt-1.5 space-y-1 text-ink">
                    {check.priceWarnings.slice(0, 4).map((w) => (
                      <li key={w.blockId} className="text-cell">
                        {w.excerpt}
                      </li>
                    ))}
                  </ul>
                  <label className="mt-2 flex items-center gap-2">
                    <Checkbox checked={ack} onCheckedChange={(v) => setAck(v === true)} />
                    These are not prices (or are allowed to be shown to every reader).
                  </label>
                </div>
              )}
              {check.reason && check.gates.passed && <FormError message={check.reason} />}
            </>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="node"
            disabled={!check?.canBaseline || (needsAck && !ack) || pending}
            onClick={async () => {
              const r = await run(baselineAction, { documentId, ref }, { success: () => "Version marked as agreed" });
              if (r.ok) setOpen(false);
            }}
          >
            {pending && <Spinner />}Mark as agreed
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ assign review

export function AssignReviewDialog({
  documentId,
  options,
  people,
  selfId,
  trigger,
  open: openProp,
  onOpenChange,
}: {
  documentId: string;
  options: { ref: string; label: string }[];
  people: PersonOption[];
  selfId: string;
  /** Omit when the dialog is opened from elsewhere (e.g. a menu item) via `open`. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = openProp ?? innerOpen;
  const setOpen = onOpenChange ?? setInnerOpen;
  const [ref, setRef] = useState(options[0]?.ref ?? "draft");
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const defaultDue = () => {
    const d = new Date(Date.now() + 3 * 86_400_000);
    d.setHours(18, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T18:00`;
  };
  const [due, setDue] = useState(defaultDue);
  const [instructions, setInstructions] = useState("");
  const { run, pending, fieldError } = useAction();
  const candidates = people.filter((p) => p.id !== selfId && (!filter || `${p.name} ${p.designation}`.toLowerCase().includes(filter.toLowerCase())));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(
              assignReviewAction,
              { documentId, ref, reviewerIds: selected, dueAt: new Date(due), instructions },
              { success: (d) => `${d.versionLabel} sent to ${d.ids.length} reviewer${d.ids.length === 1 ? "" : "s"}` },
            );
            if (r.ok) {
              setOpen(false);
              setSelected([]);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Ask someone to review</DialogTitle>
            <DialogDescription>Each reviewer marks every section as fine or with an issue, then gives an overall answer. They review the version you choose.</DialogDescription>
          </DialogHeader>
          <FieldRow label="Version" htmlFor="review-ref">
            <Select value={ref} onValueChange={setRef}>
              <SelectTrigger id="review-ref" className="w-full">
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
          </FieldRow>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Reviewers</legend>
            <Input aria-label="Filter people" placeholder="Filter by name or role" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <div className="max-h-48 overflow-y-auto border-y border-line">
              {candidates.map((p) => {
                const checked = selected.includes(p.id);
                return (
                  <label key={p.id} className={cn("flex min-h-10 cursor-pointer items-center gap-3 border-b border-line px-2 py-1.5 text-body last:border-b-0 fine:hover:bg-slab-2", checked && "bg-slab-2")}>
                    <Checkbox checked={checked} onCheckedChange={(v) => setSelected((s) => (v === true ? [...s, p.id] : s.filter((x) => x !== p.id)))} />
                    <span className="min-w-0">
                      <span className="block font-medium">{p.name}</span>
                      <span className="block truncate text-cell text-ink-muted">{p.designation}</span>
                    </span>
                  </label>
                );
              })}
              {candidates.length === 0 && <p className="px-3 py-4 text-sm text-ink-muted">No one matches “{filter}”.</p>}
            </div>
            <FormError message={fieldError("reviewerIds")} />
          </fieldset>
          <FieldRow label="Deadline" htmlFor="review-due" error={fieldError("dueAt")} hint="Your local time.">
            <Input id="review-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} required />
          </FieldRow>
          <FieldRow label="What to focus on (optional)" htmlFor="review-instructions">
            <Textarea id="review-instructions" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Feasibility of the offline sync within M2" />
          </FieldRow>
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || selected.length === 0}>
              {pending && <Spinner />}Assign {selected.length > 0 ? `${selected.length} reviewer${selected.length === 1 ? "" : "s"}` : "review"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ duplicate

export function DuplicateDialog({ documentId, projectId, versions, defaultTitle, trigger }: { documentId: string; projectId: string; versions: { id: string; label: string }[]; defaultTitle: string; trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [versionId, setVersionId] = useState(versions[0]?.id ?? "");
  const [title, setTitle] = useState(defaultTitle);
  const { run, pending, fieldError, router } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(duplicateDocumentAction, { documentId, versionId, title }, { success: "New document created", refresh: false });
            if (r.ok) {
              setOpen(false);
              router.push(`/projects/${projectId}/specs/${r.data.id}`);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Start a new document from a past version</DialogTitle>
            <DialogDescription>Creates a separate document with its own versions and agreements. Requirement keys carry over so people still recognise them.</DialogDescription>
          </DialogHeader>
          {versions.length === 0 ? (
            <p className="text-sm text-ink-muted">Save a version first; new documents start from a saved version.</p>
          ) : (
            <>
              <FieldRow label="Start from" htmlFor="dup-version">
                <Select value={versionId} onValueChange={setVersionId}>
                  <SelectTrigger id="dup-version" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {versions.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldRow>
              <FieldRow label="Title" htmlFor="dup-title" error={fieldError("title")}>
                <Input id="dup-title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={200} />
              </FieldRow>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || versions.length === 0}>
              {pending && <Spinner />}Create document
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ create

export function CreateSpecDialog({
  projectId,
  projectName,
  clientName,
  trigger,
}: {
  projectId?: string;
  projectName?: string;
  clientName?: string | null;
  trigger: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Phones: the bar's raised node starts a specification.
  useMobileNode({ label: "New specification", icon: Plus, when: ["engine"], onSelect: () => setOpen(true) });
  const [form, setForm] = useState({
    projectName: projectName ?? "",
    clientName: clientName ?? "",
    title: projectName ? `${projectName}: Software Requirements Specification` : "",
    docCode: "",
    kind: "srs" as const,
    template: "house" as "house" | "blank",
  });
  const { run, pending, fieldError } = useAction();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const pid = projectId ?? crypto.randomUUID();
            const r = await run(
              createDocumentAction,
              { projectId: pid, projectName: form.projectName, clientName: form.clientName || undefined, title: form.title, kind: form.kind, docCode: form.docCode || undefined, template: form.template },
              { success: "Specification created", refresh: false },
            );
            if (r.ok) {
              setOpen(false);
              router.push(`/projects/${pid}/specs/${r.data.id}/edit`);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>New specification</DialogTitle>
            <DialogDescription>Starts a new draft. Each requirement gets its key, like REQ-TABL-001, as you add it.</DialogDescription>
          </DialogHeader>
          {!projectId && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldRow label="Project" htmlFor="new-project" error={fieldError("projectName")}>
                <Input id="new-project" value={form.projectName} onChange={(e) => set("projectName", e.target.value)} required minLength={2} />
              </FieldRow>
              <FieldRow label="Client" htmlFor="new-client">
                <Input id="new-client" value={form.clientName} onChange={(e) => set("clientName", e.target.value)} />
              </FieldRow>
            </div>
          )}
          <FieldRow label="Title" htmlFor="new-title" error={fieldError("title")}>
            <Input id="new-title" value={form.title} onChange={(e) => set("title", e.target.value)} required minLength={3} />
          </FieldRow>
          {/* Specifications only: proposals are written on the Proposals tab, Build Blueprints on the Blueprint tab. */}
          <FieldRow label="Key code" htmlFor="new-code" error={fieldError("docCode")} hint="Used in keys like REQ-CODE-001. Leave blank to derive it.">
            <Input id="new-code" value={form.docCode} onChange={(e) => set("docCode", e.target.value.toUpperCase())} maxLength={10} placeholder="TABL" className="uppercase sm:max-w-48" />
          </FieldRow>
          <FieldRow label="Start with" htmlFor="new-template">
            <Select value={form.template} onValueChange={(v) => set("template", v as "house" | "blank")}>
              <SelectTrigger id="new-template" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="house">The portal house outline</SelectItem>
                <SelectItem value="blank">Blank document</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner />}Create and open editor
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
