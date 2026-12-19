"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shell/status-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { useAction } from "@/modules/specs/components/use-action";
import { cn } from "@/lib/utils";
import { addQuestionAction, answerQuestionAction, assumeQuestionAction, dismissQuestionAction, reopenQuestionAction } from "../actions";
import type { QuestionDTO } from "../model/dto";
import { areaLabel } from "./score";

const STATUS_TONE = { open: "warning", answered: "success", assumed: "info", dismissed: "muted" } as const;
const STATUS_TEXT = { open: "Open", answered: "Answered", assumed: "Assumed", dismissed: "Dismissed" } as const;

/** team members a team answer can name: work names only (BUILD-CONTRACT §9); the recorder is first. */
export type TeamPerson = { id: string; name: string };

function FieldError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-center gap-1.5 text-cell text-bad">
      <span className="glyph" data-shape="slash" aria-hidden />
      {message}
    </p>
  );
}

/** Inline answer form (DIRECTION.md §8): opens under the question on a Slab 2 wash; records who said it, where and when. */
function AnswerForm({ q, contacts, team, onDone }: { q: QuestionDTO; contacts: string[]; team: TeamPerson[]; onDone: () => void }) {
  const { run, pending, fieldError } = useAction();
  const [choice, setChoice] = useState("");
  const [text, setText] = useState("");
  const [by, setBy] = useState<"client" | "team">("client");
  const [name, setName] = useState(contacts[0] ?? "");
  const [teamId, setTeamId] = useState(team[0]?.id ?? "");
  const [channel, setChannel] = useState("");
  const answer = q.answerFormat === "choice" || q.answerFormat === "yes_no" ? [choice, text.trim()].filter(Boolean).join(". ") : text.trim();
  const options = q.answerFormat === "yes_no" ? ["Yes", "No"] : q.options;
  const listId = `contacts-${q.id}`;
  return (
    <form
      className="kw-fade mt-4 space-y-4 rounded-sm bg-slab-2 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const who = by === "team" ? { answeredByName: "", answeredByEmployeeId: teamId || null } : { answeredByName: name };
        const res = await run(answerQuestionAction, { questionId: q.id, answer, answeredByKind: by, ...who, channel }, { success: (d) => (d.ambiguity === null ? "Answer recorded." : `Answer recorded. Ambiguity is now ${d.ambiguity}.`) });
        if (res.ok) onDone();
      }}
    >
      {options.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-ui text-ink">Answer</legend>
          <div className="flex flex-wrap gap-2">
            {options.map((o) => (
              <label
                key={o}
                className={cn(
                  "inline-flex h-9 cursor-pointer items-center rounded-sm border border-line-strong px-3 text-ui text-ink transition-[background-color,border-color] duration-(--dur-ui) ease-out has-checked:border-ink has-checked:bg-slab has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring coarse:h-11",
                )}
              >
                <input type="radio" name={`opt-${q.id}`} value={o} checked={choice === o} onChange={() => setChoice(o)} className="sr-only" />
                {o}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={`ans-${q.id}`} className="text-ui text-ink">
          {options.length ? "Details · optional" : "Answer"}
        </Label>
        {q.answerFormat === "number" ? (
          <Input id={`ans-${q.id}`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={Boolean(fieldError("answer"))} className="bg-slab" />
        ) : (
          <Textarea id={`ans-${q.id}`} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={q.answerFormat === "list" ? "One item per line" : "In the client’s words where possible"} aria-invalid={Boolean(fieldError("answer"))} className="bg-slab" />
        )}
        <FieldError message={fieldError("answer")} />
      </div>
      <div className="grid gap-4 sm:grid-cols-[auto_1fr_1fr]">
        <fieldset>
          <legend className="mb-1.5 text-ui text-ink">Answered by</legend>
          <div className="inline-flex gap-1">
            {(["client", "team"] as const).map((k) => (
              <label key={k} className="inline-flex h-9 cursor-pointer items-center rounded-sm border border-transparent px-3 text-ui text-ink-muted transition-[background-color,color] duration-(--dur-ui) ease-out has-checked:bg-slab has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring coarse:h-11">
                <input type="radio" name={`by-${q.id}`} className="sr-only" checked={by === k} onChange={() => setBy(k)} />
                {k === "client" ? "Client" : "Our team"}
              </label>
            ))}
          </div>
        </fieldset>
        {by === "team" ? (
          <div className="grid gap-1.5">
            <Label htmlFor={`team-${q.id}`} className="text-ui text-ink">
              Team member
            </Label>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger id={`team-${q.id}`} className="w-full bg-slab" aria-invalid={Boolean(fieldError("answeredByEmployeeId"))}>
                <SelectValue placeholder="Choose who gave the answer" />
              </SelectTrigger>
              <SelectContent>
                {team.map((p, i) => (
                  <SelectItem key={p.id} value={p.id}>
                    {i === 0 ? `${p.name} (you)` : p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError message={fieldError("answeredByEmployeeId")} />
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor={`name-${q.id}`} className="text-ui text-ink">
              Client contact
            </Label>
            <Input id={`name-${q.id}`} list={listId} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(fieldError("answeredByName"))} className="bg-slab" />
            <datalist id={listId}>
              {contacts.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <FieldError message={fieldError("answeredByName")} />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor={`ch-${q.id}`} className="text-ui text-ink">
            Where · call, email, date
          </Label>
          <Input id={`ch-${q.id}`} value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="Call, Tue 18 Nov" className="bg-slab" />
        </div>
      </div>
      {by === "team" && <p className="text-cell text-ink-muted">Answers relayed by the team are recorded, but they cannot back a client-stated requirement; the spec marks such items as inferred.</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="outline" size="sm" disabled={pending || !answer}>
          {pending && <Spinner data-icon="inline-start" />}
          Record answer
        </Button>
      </div>
    </form>
  );
}

function TextDialog({ title, description, label, initial, confirm, required, onSubmit, trigger }: { title: string; description: string; label: string; initial: string; confirm: string; required?: boolean; onSubmit: (v: string) => Promise<boolean>; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="dlg-text" className="text-ui text-ink">
            {label}
          </Label>
          <Textarea id="dlg-text" rows={3} value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="node"
            disabled={busy || (required && !value.trim())}
            onClick={async () => {
              setBusy(true);
              const ok = await onSubmit(value);
              setBusy(false);
              if (ok) setOpen(false);
            }}
          >
            {busy && <Spinner data-icon="inline-start" />}
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One question on a hairline (DIRECTION.md §5.3): ref · state glyph + word · Blocking as an Ink tag · area · round; the answer with its provenance. */
function QuestionRow({ q, canRun, contacts, team }: { q: QuestionDTO; canRun: boolean; contacts: string[]; team: TeamPerson[] }) {
  const [answering, setAnswering] = useState(false);
  const { run } = useAction();
  return (
    <li className={cn("border-t border-line py-4 first:border-0", q.status === "dismissed" && "opacity-70")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-muted">
        <span className="tabular text-ink">{q.ref}</span>
        <StatusBadge tone={STATUS_TONE[q.status]}>{STATUS_TEXT[q.status]}</StatusBadge>
        {q.blocking && <Badge variant="default">Blocking</Badge>}
        <span>
          {areaLabel(q.area)} · round {q.round}
          {q.origin === "manual" ? " · added by the team" : ""}
        </span>
      </div>
      <p className="mt-1.5 max-w-[68ch] text-body font-medium text-ink">{q.text}</p>
      {q.whyItMatters && <p className="mt-1 max-w-[68ch] text-cell text-ink-muted">{q.whyItMatters}</p>}
      {q.status === "open" && q.defaultAssumption && (
        <p className="mt-2 max-w-[68ch] text-cell text-ink-muted">
          <span className="text-ink">If no one answers:</span> {q.defaultAssumption}
        </p>
      )}
      {(q.status === "answered" || q.status === "assumed") && (
        <div className="mt-3 max-w-[68ch] border-l border-line-strong pl-3">
          <p className="text-body text-ink">{q.answer}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-cell text-ink-muted">
            <Badge variant="outline">{q.status === "assumed" ? "Assumption" : q.answeredByKind === "client" ? "Client-stated" : "Team-relayed"}</Badge>
            <span>
              {q.status === "assumed" ? "by the team" : (q.answeredByName ?? "unknown")}
              {q.answerChannel ? ` · ${q.answerChannel}` : ""}
              {q.recordedByName ? ` · recorded by ${q.recordedByName}` : ""}
            </span>
          </p>
        </div>
      )}
      {q.status === "dismissed" && q.dismissReason && <p className="mt-2 text-cell text-ink-muted">Dismissed: {q.dismissReason}</p>}
      {q.resolves.length > 0 && <p className="tabular mt-2 text-micro font-normal text-ink-muted">Resolves {q.resolves.join(", ")}</p>}
      {canRun && !answering && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {q.status === "open" && (
            <>
              <Button size="sm" variant="outline" onClick={() => setAnswering(true)}>
                Record answer
              </Button>
              <TextDialog
                title={`Close ${q.ref} with an assumption`}
                description="The assumption is recorded instead of an answer and must be acknowledged before the spec is baselined."
                label="Assumption we will make"
                initial={q.defaultAssumption}
                confirm="Record assumption"
                required
                onSubmit={async (v) => (await run(assumeQuestionAction, { questionId: q.id, assumption: v }, { success: "Assumption recorded." })).ok}
                trigger={
                  <Button size="sm" variant="quiet">
                    Assume default
                  </Button>
                }
              />
              <TextDialog
                title={`Dismiss ${q.ref}`}
                description="Dismissed questions stay in the register with your reason, and are not asked again."
                label="Why it no longer matters"
                initial=""
                confirm="Dismiss"
                required
                onSubmit={async (v) => (await run(dismissQuestionAction, { questionId: q.id, reason: v }, { success: "Question dismissed." })).ok}
                trigger={
                  <Button size="sm" variant="quiet">
                    Dismiss
                  </Button>
                }
              />
            </>
          )}
          {q.status !== "open" && (
            <Button size="sm" variant="quiet" onClick={() => run(reopenQuestionAction, { questionId: q.id }, { success: "Question reopened." })}>
              Reopen
            </Button>
          )}
        </div>
      )}
      {answering && <AnswerForm q={q} contacts={contacts} team={team} onDone={() => setAnswering(false)} />}
    </li>
  );
}

function AddQuestion({ projectId, areas }: { projectId: string; areas: string[] }) {
  const { run, pending, fieldError } = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [area, setArea] = useState(areas[0] ?? "scope");
  const [blocking, setBlocking] = useState(false);
  const [why, setWhy] = useState("");
  const [def, setDef] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="quiet" size="sm">
          <Plus data-icon="inline-start" />
          Add a question
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a question to the register</DialogTitle>
          <DialogDescription>Questions the team wants to ask the client. They count toward the ambiguity score like mine.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const res = await run(addQuestionAction, { projectId, text, area, blocking, whyItMatters: why, defaultAssumption: def }, { success: "Question added." });
            if (res.ok) {
              setOpen(false);
              setText("");
              setWhy("");
              setDef("");
            }
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="q-text" className="text-ui text-ink">
              Question
            </Label>
            <Textarea id="q-text" rows={2} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={Boolean(fieldError("text"))} />
            <FieldError message={fieldError("text")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="q-area" className="text-ui text-ink">
                Area
              </Label>
              <Input id="q-area" list="q-areas" value={area} onChange={(e) => setArea(e.target.value)} />
              <datalist id="q-areas">
                {areas.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </div>
            <div className="flex items-end gap-2 pb-2">
              <Switch id="q-blocking" checked={blocking} onCheckedChange={setBlocking} />
              <Label htmlFor="q-blocking" className="text-ui text-ink">
                Blocking
              </Label>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="q-why" className="text-ui text-ink">
              Why it matters
            </Label>
            <Input id="q-why" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
          {!blocking && (
            <div className="grid gap-1.5">
              <Label htmlFor="q-def" className="text-ui text-ink">
                Default if the client does not answer
              </Label>
              <Input id="q-def" value={def} onChange={(e) => setDef(e.target.value)} aria-invalid={Boolean(fieldError("defaultAssumption"))} />
              <FieldError message={fieldError("defaultAssumption")} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Add question
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** ENG-07: the open-question register with the answer loop; filter chips carry counts. */
export function QuestionRegister({ projectId, questions, canRun, contacts, team = [], areas }: { projectId: string; questions: QuestionDTO[]; canRun: boolean; contacts: string[]; team?: TeamPerson[]; areas: string[] }) {
  const [filter, setFilter] = useState<"open" | "closed" | "all">("open");
  const counts = useMemo(() => ({ open: questions.filter((q) => q.status === "open").length, closed: questions.filter((q) => q.status !== "open").length, all: questions.length }), [questions]);
  const shown = questions
    .filter((q) => (filter === "open" ? q.status === "open" : filter === "closed" ? q.status !== "open" : true))
    .sort((a, b) => Number(b.status === "open" && b.blocking) - Number(a.status === "open" && a.blocking) || b.priorityScore - a.priorityScore || a.ref.localeCompare(b.ref));
  return (
    <div className="slab">
      <div className="slab__head flex-wrap gap-y-2">
        <div role="group" aria-label="Filter questions" className="flex flex-wrap items-center gap-1">
          {(["open", "closed", "all"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-ui transition-[background-color,color] duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:h-[1.875rem]",
                filter === f ? "bg-slab-2 text-ink" : "text-ink-muted fine:hover:text-ink",
              )}
            >
              {f === "open" ? "Open" : f === "closed" ? "Answered or closed" : "All"} <span className="tabular text-cell text-ink-muted">{counts[f]}</span>
            </button>
          ))}
        </div>
        {canRun && <AddQuestion projectId={projectId} areas={areas} />}
      </div>
      <div className="slab__body">
        {shown.length === 0 ? (
          <EmptyState
            compact
            piece="lower"
            title={filter === "open" ? "No open questions." : "Nothing here yet."}
            description={filter === "open" ? "Every question in the register is answered, assumed or dismissed. Run another round if the score still shows gaps." : "Answered and closed questions appear here."}
            className="border-0 px-0 py-2"
          />
        ) : (
          <ul>
            {shown.map((q) => (
              <QuestionRow key={q.id} q={q} canRun={canRun} contacts={contacts} team={team} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
