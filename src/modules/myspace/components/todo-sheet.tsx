"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, ArrowRightLeft, ExternalLink, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SegmentedControl } from "@/components/shell/segmented-control";
import { newId } from "@/platform/ids";
import { usePhone } from "@/modules/tasks/components/use-phone";
import type { ChecklistItem } from "../schema";
import type { TodoItem } from "../service";
import { updateTodoAction } from "../actions";
import type { TodoPriority } from "../constants";
import { FieldError, FieldLabel } from "./shared";
import { ReminderForm } from "./reminders";

/** Edit a to-do (ME-02): title, notes, due day and time, priority, steps, and a reminder. */
interface SheetProps {
  todo: TodoItem | null;
  timeZone: string;
  canMoveToActionItems: boolean;
  onClose: () => void;
  onMoveToActionItems: (t: TodoItem) => void;
  onDelete: (t: TodoItem) => void;
}

export function TodoSheet(props: SheetProps) {
  const phone = usePhone();
  return (
    <Sheet open={Boolean(props.todo)} onOpenChange={(o) => !o && props.onClose()}>
      <SheetContent side={phone ? "bottom" : "right"} className="gap-0 sm:max-w-[36rem]">
        <SheetHeader className="border-b border-line pb-4">
          <SheetTitle>Edit to-do</SheetTitle>
          <SheetDescription>Only you can see this to-do.</SheetDescription>
        </SheetHeader>
        {props.todo && <TodoEditor key={props.todo.id} {...props} todo={props.todo} />}
      </SheetContent>
    </Sheet>
  );
}

/** The form, keyed by the to-do, so its fields start from that to-do every time it opens. */
function TodoEditor({ todo, timeZone, canMoveToActionItems, onClose, onMoveToActionItems, onDelete }: SheetProps & { todo: TodoItem }) {
  const router = useRouter();
  const uid = useId();
  const [pending, start] = useTransition();
  const [title, setTitle] = useState(todo.title);
  const [notes, setNotes] = useState(todo.notes ?? "");
  const [dueDate, setDueDate] = useState(todo.dueDate ?? "");
  const [dueTime, setDueTime] = useState(todo.dueTime ?? "");
  const [priority, setPriority] = useState<TodoPriority>(todo.priority);
  const [steps, setSteps] = useState<ChecklistItem[]>(todo.checklist);
  const [newStep, setNewStep] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [remind, setRemind] = useState(false);

  const addStep = () => {
    const text = newStep.trim();
    if (!text) return;
    setSteps((s) => [...s, { id: newId().slice(-12), text, done: false }]);
    setNewStep("");
  };

  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (pending) return;
    start(async () => {
      setFailed(null);
      const r = await updateTodoAction({
        id: todo.id,
        title,
        notes: notes || null,
        dueDate: dueDate || null,
        dueTime: dueDate && dueTime ? dueTime : null,
        priority,
        checklist: newStep.trim() ? [...steps, { id: newId().slice(-12), text: newStep.trim(), done: false }] : steps,
      });
      if (!r.ok) {
        setErrors(r.error.fieldErrors ?? {});
        setFailed(r.error.message);
        return;
      }
      toast.success("To-do saved");
      onClose();
      router.refresh();
    });
  };

  return (
    <>
      <form
        id={`${uid}-form`}
        onSubmit={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
        className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
        noValidate
      >
        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${uid}-title`}>What to do</FieldLabel>
          <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} aria-invalid={!!errors.title || undefined} />
          <FieldError id={`${uid}-title-err`} messages={errors.title} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-date`} note="optional">
              Day
            </FieldLabel>
            <Input id={`${uid}-date`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="tabular-nums" aria-invalid={!!errors.dueDate || undefined} />
            <FieldError id={`${uid}-date-err`} messages={errors.dueDate} />
          </div>
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-time`} note="optional">
              Time
            </FieldLabel>
            <Input id={`${uid}-time`} type="time" value={dueTime} disabled={!dueDate} onChange={(e) => setDueTime(e.target.value)} className="tabular-nums" aria-describedby={!dueDate ? `${uid}-time-why` : undefined} />
            {!dueDate && (
              <p id={`${uid}-time-why`} className="text-cell text-ink-2">
                Pick a day first.
              </p>
            )}
          </div>
        </div>
        <p className="-mt-3 text-cell text-ink-2">No day means Someday.</p>

        <div className="space-y-1.5">
          <span id={`${uid}-prio`} className="block text-ui font-semibold text-ink">
            Priority
          </span>
          <SegmentedControl
            label="Priority"
            value={priority}
            onChange={setPriority}
            options={[
              { value: "normal", label: "Normal" },
              { value: "high", label: "High" },
            ]}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-ui font-semibold text-ink">Steps</legend>
          {steps.length > 0 && (
            <ul className="space-y-1">
              {steps.map((s, i) => (
                <li key={s.id} className="flex items-center gap-2.5 rounded-[10px] px-1 py-1 fine:hover:bg-raised">
                  <Checkbox
                    id={`${uid}-s-${s.id}`}
                    checked={s.done}
                    onCheckedChange={(c) => setSteps((all) => all.map((x, j) => (j === i ? { ...x, done: c === true } : x)))}
                  />
                  <label htmlFor={`${uid}-s-${s.id}`} className={s.done ? "min-w-0 flex-1 text-body text-ink-2 line-through" : "min-w-0 flex-1 text-body text-ink"}>
                    {s.text}
                  </label>
                  <Button type="button" variant="ghost" size="icon-sm" className="coarse:size-11" aria-label={`Remove step “${s.text}”`} onClick={() => setSteps((all) => all.filter((_, j) => j !== i))}>
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <label htmlFor={`${uid}-step`} className="sr-only">
              New step
            </label>
            <Input
              id={`${uid}-step`}
              value={newStep}
              onChange={(e) => setNewStep(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  addStep();
                }
              }}
              placeholder="Add a step"
              maxLength={200}
            />
            <Button type="button" variant="outline" onClick={addStep} aria-disabled={!newStep.trim() || undefined}>
              <Plus aria-hidden /> Add step
            </Button>
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <FieldLabel htmlFor={`${uid}-notes`} note="optional">
            Notes
          </FieldLabel>
          <Textarea id={`${uid}-notes`} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} />
        </div>

        {todo.sourceUrl && (
          <a href={todo.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-ui font-semibold text-action-ink fine:hover:underline">
            <ExternalLink aria-hidden className="size-4 shrink-0" />
            <span className="truncate">Open the page it came from</span>
          </a>
        )}

        <section aria-labelledby={`${uid}-rem`} className="space-y-2 border-t border-line pt-4">
          <h3 id={`${uid}-rem`} className="text-ui font-semibold text-ink">
            Reminder
          </h3>
          {todo.reminder ? (
            <p className="flex items-center gap-2 text-body text-ink">
              <AlarmClock aria-hidden className="size-4 text-a-teal" />
              {todo.reminder.when}
              <a href={`/me?tab=reminders&r=${todo.reminder.id}`} className="text-ui font-semibold text-action-ink fine:hover:underline">
                Change
              </a>
            </p>
          ) : remind ? (
            <ReminderForm
              timeZone={timeZone}
              initialTitle={title}
              initialDate={dueDate || undefined}
              initialTime={dueTime || undefined}
              todoId={todo.id}
              compact
              onDone={() => {
                setRemind(false);
                router.refresh();
              }}
            />
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setRemind(true)}>
              <AlarmClock aria-hidden /> Remind me about this
            </Button>
          )}
        </section>

        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {canMoveToActionItems && (
            <Button type="button" variant="outline" size="sm" onClick={() => onMoveToActionItems(todo)}>
              <ArrowRightLeft aria-hidden /> Move to Action items
            </Button>
          )}
          <Button type="button" variant="danger" size="sm" onClick={() => onDelete(todo)}>
            <Trash2 aria-hidden /> Delete
          </Button>
        </div>
        {canMoveToActionItems && <p className="-mt-3 text-cell text-ink-2">Action items are work your team can see. Moving it takes it out of My space.</p>}
      </form>
    <SheetFooter className="flex-row items-center justify-between gap-3">
      <p className="min-w-0 flex-1 truncate text-cell text-ink-2" aria-live="polite">
        {failed ? <span className="text-bad-ink">{failed}</span> : null}
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={`${uid}-form`} variant="primary" aria-disabled={pending || !title.trim() || undefined} onClick={(e) => (pending || !title.trim()) && e.preventDefault()}>
          {pending ? <Spinner /> : null}
          Save to-do
        </Button>
      </div>
    </SheetFooter>
    </>
  );
}
