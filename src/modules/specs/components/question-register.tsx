"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { StatusBadge } from "@/components/shell/status-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { acknowledgeAssumptionAction, addOpenQuestionAction, updateOpenQuestionAction } from "../actions";
import type { BlockOf } from "../model/blocks";
import { FieldRow } from "./dialogs";
import { useAction } from "./use-action";

type Q = BlockOf<"open_question">;
type A = BlockOf<"assumption">;

function AddQuestion({ documentId }: { documentId: string }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ text: "", area: "", owner: "", whyItMatters: "", blocking: false });
  const { run, pending, fieldError } = useAction();
  // Phones: the bar's raised node adds a question.
  useMobileNode({ label: "Add question", icon: Plus, when: ["engine"], onSelect: () => setOpen(true) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="node" className="hidden md:inline-flex">
          Add question
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(addOpenQuestionAction, { documentId, ...f }, { success: "Question added to the register" });
            if (r.ok) {
              setOpen(false);
              setF({ text: "", area: "", owner: "", whyItMatters: "", blocking: false });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Add an open question</DialogTitle>
            <DialogDescription>It is added to the Open questions section of the draft. A blocking question stops the draft being agreed until it is answered.</DialogDescription>
          </DialogHeader>
          <FieldRow label="Question" htmlFor="q-text" error={fieldError("text")}>
            <Textarea id="q-text" rows={3} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} required minLength={5} />
          </FieldRow>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldRow label="Area" htmlFor="q-area">
              <Input id="q-area" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} placeholder="Point of sale" />
            </FieldRow>
            <FieldRow label="Who can answer" htmlFor="q-owner">
              <Input id="q-owner" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} placeholder="Client owner" />
            </FieldRow>
          </div>
          <FieldRow label="Why it matters" htmlFor="q-why">
            <Input id="q-why" value={f.whyItMatters} onChange={(e) => setF({ ...f, whyItMatters: e.target.value })} />
          </FieldRow>
          <label className="flex min-h-7 items-center gap-2 text-body text-ink">
            <Checkbox checked={f.blocking} onCheckedChange={(v) => setF({ ...f, blocking: v === true })} /> Stops the draft being agreed until answered
          </label>
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner />}Add question
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AnswerDialog({ documentId, q }: { documentId: string; q: Q }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"answered" | "assumed" | "open">(q.status === "open" ? "answered" : q.status);
  const [answer, setAnswer] = useState(q.answer);
  const { run, pending, fieldError } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={q.status === "open" ? "outline" : "quiet"} size="sm">
          {q.status === "open" ? "Answer" : "Edit answer"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(updateOpenQuestionAction, { documentId, blockId: q.id, status, answer }, { success: status === "open" ? "Question reopened" : "Question closed" });
            if (r.ok) setOpen(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>Close this question</DialogTitle>
            <DialogDescription>{q.text}</DialogDescription>
          </DialogHeader>
          <fieldset className="grid gap-1">
            <legend className="mb-1.5 text-ui text-ink">Outcome</legend>
            {(
              [
                ["answered", "Answered", "Someone with authority gave the answer."],
                ["assumed", "Assumed", "We proceed on an assumption. It is added to Assumptions and must be acknowledged."],
                ["open", "Still open", "Keep it in the register."],
              ] as const
            ).map(([v, label, hint]) => (
              <label key={v} className={cn("flex min-h-10 cursor-pointer items-start gap-2.5 rounded-sm border border-transparent px-2.5 py-2 transition-colors duration-(--dur-ui) ease-out", status === v ? "border-line-strong bg-slab-2" : "fine:hover:bg-slab-2")}>
                <input type="radio" name="q-status" value={v} checked={status === v} onChange={() => setStatus(v)} className="mt-1 accent-[var(--ink)]" />
                <span>
                  <span className="block text-body font-medium text-ink">{label}</span>
                  <span className="block text-cell text-ink-muted">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {status !== "open" && (
            <FieldRow label={status === "assumed" ? "The assumption we are making" : "The answer"} htmlFor="q-answer" error={fieldError("answer")}>
              <Textarea id="q-answer" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} required />
            </FieldRow>
          )}
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner />}Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const chip = (active: boolean) =>
  cn(
    "inline-flex h-[1.375rem] items-center gap-1 rounded-xs border px-1.5 text-micro transition-colors duration-(--dur-ui) ease-out",
    active ? "border-line-strong bg-slab-2 text-ink" : "border-line text-ink-muted fine:hover:text-ink",
  );

/** Open questions and assumptions as ledger rows with Open / Answered / Assumed words (DIRECTION.md §11.10). */
export function QuestionRegister({ documentId, questions, assumptions, canEdit }: { documentId: string; questions: Q[]; assumptions: A[]; canEdit: boolean }) {
  const [filter, setFilter] = useState<"open" | "closed" | "all">("open");
  const { run } = useAction();
  const shown = questions.filter((q) => (filter === "all" ? true : filter === "open" ? q.status === "open" : q.status !== "open"));
  const openCount = questions.filter((q) => q.status === "open").length;
  const blockingOpen = questions.filter((q) => q.blocking && q.status === "open").length;
  const unacknowledged = assumptions.filter((a) => !a.acknowledged).length;
  return (
    <div className="space-y-5">
      <div className="kw-settle flex flex-col gap-3 md:flex-row md:items-end md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
        <p className="max-w-[72ch] text-body text-ink-muted">
          {openCount === 0 ? "No question is open" : openCount === 1 ? "One question is open" : `${openCount} questions are open`}
          {blockingOpen > 0 ? `, ${blockingOpen} blocking agreement` : ""}. {assumptions.length} assumption{assumptions.length === 1 ? "" : "s"}
          {unacknowledged > 0 ? `, ${unacknowledged} still to acknowledge` : assumptions.length ? ", all acknowledged" : ""}.
        </p>
        {canEdit && <AddQuestion documentId={documentId} />}
      </div>

      <Section
        title="Questions"
        index={2}
        contentClassName="pt-0"
        actions={
          <div className="flex gap-1" role="group" aria-label="Filter questions">
            {(["open", "closed", "all"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={chip(filter === k)}>
                {k === "open" ? "Open" : k === "closed" ? "Closed" : "All"}
                <span className="tabular font-normal">{k === "open" ? openCount : k === "closed" ? questions.length - openCount : questions.length}</span>
              </button>
            ))}
          </div>
        }
      >
        {shown.length === 0 ? (
          <EmptyState
            piece="lower"
            compact
            className="mt-3"
            title={filter === "open" ? "No open questions." : "No questions here."}
            description="Questions the team needs the client to answer live here and in the Open questions section of the document."
          />
        ) : (
          <Ledger>
            {shown.map((q) => (
              <div key={q.id} className="py-1">
                <LedgerRow
                  lines={2}
                  className="max-md:grid-cols-1 max-md:gap-y-1 max-md:py-1"
                  state={
                    <span className="flex items-center gap-3">
                      {q.blocking && q.status === "open" && <StatusBadge tone="danger">Blocks agreement</StatusBadge>}
                      <StatusBadge tone={q.status === "open" ? "warning" : q.status === "answered" ? "success" : "info"}>
                        {q.status === "open" ? "Open" : q.status === "answered" ? "Answered" : "Assumed"}
                      </StatusBadge>
                    </span>
                  }
                  action={canEdit ? <AnswerDialog documentId={documentId} q={q} /> : undefined}
                >
                  <p className="py-2 text-body text-ink">{q.text}</p>
                  {(q.area || q.owner || q.whyItMatters) && <p className="-mt-1 pb-2 text-cell text-ink-muted">{[q.area, q.owner, q.whyItMatters ? `Why it matters · ${q.whyItMatters}` : null].filter(Boolean).join(" · ")}</p>}
                </LedgerRow>
                {q.answer && (
                  <p className="max-w-[72ch] pb-2 text-cell text-ink">
                    <span className="text-ink-muted">{q.status === "assumed" ? "Assumed · " : "Answer · "}</span>
                    {q.answer}
                  </p>
                )}
              </div>
            ))}
          </Ledger>
        )}
      </Section>

      <Section title="Assumptions" count={assumptions.length} description="The team must accept every assumption before the draft can be agreed." index={3} contentClassName="pt-0">
        {assumptions.length === 0 ? (
          <p className="py-3 text-cell text-ink-muted">No assumptions recorded.</p>
        ) : (
          <Ledger>
            {assumptions.map((a) => (
              <LedgerRow
                key={a.id}
                lines={2}
                className="max-md:grid-cols-1 max-md:gap-y-1 max-md:py-1"
                state={<StatusBadge tone={a.acknowledged ? "success" : "warning"}>{a.acknowledged ? "Acknowledged" : "Pending"}</StatusBadge>}
              >
                  <label htmlFor={`ack-${a.id}`} className="flex items-start gap-3 py-2 text-body text-ink">
                    <Checkbox
                      id={`ack-${a.id}`}
                      checked={a.acknowledged}
                      disabled={!canEdit}
                      onCheckedChange={(v) => run(acknowledgeAssumptionAction, { documentId, blockId: a.id, acknowledged: v === true }, { success: v === true ? "Assumption acknowledged" : "Acknowledgement removed" })}
                      className="mt-1"
                      aria-describedby={`ack-${a.id}-text`}
                    />
                    <span id={`ack-${a.id}-text`}>
                      {a.text}
                      {(a.owner || a.validateBy) && <span className="mt-0.5 block text-cell text-ink-muted">{[a.owner, a.validateBy ? `validate by ${a.validateBy}` : null].filter(Boolean).join(" · ")}</span>}
                    </span>
                  </label>
              </LedgerRow>
            ))}
          </Ledger>
        )}
      </Section>
    </div>
  );
}
