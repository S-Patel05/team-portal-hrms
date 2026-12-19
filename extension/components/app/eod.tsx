import { useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, FileText, Plus, X } from "lucide-react";
import type { EodResponse } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { formatDay, formatDuration, formatTime } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { Button, IconButton } from "../ui/button";
import { ErrorLine, Group, Pill, SectionHead, Skeleton } from "../ui/display";
import { Field, Input, Textarea } from "../ui/field";
import { useToast } from "../ui/toast";

type Kind = EodResponse["lines"][number]["kind"];
const KINDS: Kind[] = ["done", "in_progress", "blocker", "tomorrow"];

interface Line {
  key: number;
  kind: Kind;
  text: string;
  actionItemId: string | null;
}

/** The form's starting lines: the saved report, else the portal's prefill, else one empty "done" line. */
export function initialLines(eod: EodResponse): Omit<Line, "key">[] {
  const source = eod.status === "not_started" && eod.prefill ? eod.prefill.lines : eod.lines;
  const lines = source.map((l) => ({ kind: l.kind, text: l.text, actionItemId: l.actionItemId ?? null }));
  return lines.length ? lines : [{ kind: "done", text: "", actionItemId: null }];
}

export function initialMinutes(eod: EodResponse): number | null {
  return eod.minutesWorked ?? eod.prefill?.minutesWorked ?? eod.attendanceMinutes ?? null;
}

/** End-of-day report: status in one line, the form in place (EXT-08). */
export function EodSection({ timeZone, origin }: { timeZone: string; origin: string }) {
  const headId = useId();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: K.eod, queryFn: () => api("eodGet") });
  const eod = q.data;

  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="End-of-day report" />
      {q.isPending ? (
        <Group className="mt-2 p-3">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="mt-3 h-9 w-32" />
        </Group>
      ) : q.isError || !eod ? (
        <ErrorLine className="mt-2" message={`Couldn’t load your report. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      ) : open && eod.editable ? (
        <EodForm eod={eod} onClose={() => setOpen(false)} />
      ) : (
        <Group className="mt-2 flex items-center gap-3 p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
            <FileText aria-hidden className="size-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-ui font-semibold text-foreground">
              {eod.status === "submitted" || eod.status === "reviewed" ? (
                <Pill tone="success">{eod.status === "reviewed" ? "Reviewed" : "Sent"}</Pill>
              ) : eod.status === "draft" ? (
                <Pill tone="neutral">Draft saved</Pill>
              ) : (
                <Pill tone="warning">Not sent yet</Pill>
              )}
              {eod.late && <Pill tone="warning">Late</Pill>}
            </p>
            <p className="mt-1 text-2xs text-muted-foreground">
              {eod.submittedAt ? `Sent at ${formatTime(eod.submittedAt, timeZone)} · ` : ""}
              {formatDay(eod.workDate)}
              {!eod.isWorkingDay && " · not a working day"}
            </p>
          </div>
          {eod.editable ? (
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              {eod.status === "not_started" ? "Write report" : eod.status === "draft" ? "Finish" : "Edit"}
            </Button>
          ) : (
            <a href={portalUrl(origin, eod.href)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ui font-medium text-signal-text hover:underline">
              Open
              <ArrowUpRight aria-hidden className="size-4" />
            </a>
          )}
        </Group>
      )}
    </section>
  );
}

function EodForm({ eod, onClose }: { eod: EodResponse; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [nextKey, setNextKey] = useState(1000);
  const [lines, setLines] = useState<Line[]>(() => initialLines(eod).map((l, i) => ({ ...l, key: i })));
  const start = initialMinutes(eod);
  const [hours, setHours] = useState(start === null ? "" : String(Math.floor(start / 60)));
  const [minutes, setMinutes] = useState(start === null ? "" : String(start % 60));
  const [notes, setNotes] = useState(eod.notes ?? "");

  const minutesWorked = useMemo(() => {
    if (hours.trim() === "" && minutes.trim() === "") return null;
    const h = Number(hours || 0);
    const m = Number(minutes || 0);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return Math.max(0, Math.min(1440, Math.round(h * 60 + m)));
  }, [hours, minutes]);

  const save = useMutation({
    mutationFn: (submit: boolean) =>
      api("eodSave", {
        body: {
          workDate: eod.workDate,
          lines: lines.filter((l) => l.text.trim()).map((l) => ({ kind: l.kind, text: l.text.trim(), actionItemId: l.actionItemId })),
          minutesWorked,
          notes: notes.trim() || null,
          submit,
        },
      }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.eod);
      onClose();
    },
  });

  const add = (kind: Kind) => {
    setLines((all) => [...all, { key: nextKey, kind, text: "", actionItemId: null }]);
    setNextKey((k) => k + 1);
  };
  const update = (key: number, text: string) => setLines((all) => all.map((l) => (l.key === key ? { ...l, text } : l)));
  const remove = (key: number) => setLines((all) => all.filter((l) => l.key !== key));
  const linesError = fieldError(save.error, "lines");
  const minutesError = fieldError(save.error, "minutesWorked");

  return (
    <form
      className="kw-enter mt-2 grid gap-4 rounded-lg border border-border bg-card p-3 shadow-slab"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(true);
      }}
    >
      <p className="text-cell text-muted-foreground">
        Report for <span className="font-medium text-foreground">{formatDay(eod.workDate)}</span>
        {eod.prefill && eod.status === "not_started" && " · filled in from today’s tasks. Edit anything."}
      </p>

      {KINDS.map((kind) => {
        const own = lines.filter((l) => l.kind === kind);
        return (
          <fieldset key={kind} className="grid gap-2">
            <legend className="mb-1 text-colhead text-foreground">{eod.kindLabels[kind]}</legend>
            {own.map((l, i) => (
              <div key={l.key} className="flex items-start gap-1">
                <Textarea
                  aria-label={`${eod.kindLabels[kind]}, line ${i + 1}`}
                  rows={2}
                  value={l.text}
                  maxLength={1000}
                  className="min-h-16"
                  onChange={(e) => update(l.key, e.target.value)}
                />
                <IconButton label={`Remove line ${i + 1} from ${eod.kindLabels[kind]}`} onClick={() => remove(l.key)}>
                  <X />
                </IconButton>
              </div>
            ))}
            <Button variant="link" className="justify-self-start" onClick={() => add(kind)}>
              <Plus aria-hidden />
              Add a line
            </Button>
          </fieldset>
        );
      })}
      {linesError && <ErrorLine message={linesError} />}

      <Field
        label="Hours worked"
        hint={eod.attendanceMinutes !== null ? `Your clock shows ${formatDuration(eod.attendanceMinutes)} for this day.` : undefined}
        error={minutesError}
      >
        {({ id, describedBy, invalid }) => (
          <div className="flex items-center gap-2">
            <Input id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} inputMode="numeric" className="w-20 text-center tabular" value={hours} onChange={(e) => setHours(e.target.value.replace(/[^\d]/g, "").slice(0, 2))} />
            <span className="text-cell text-muted-foreground">h</span>
            <Input aria-label="Minutes worked" inputMode="numeric" className="w-20 text-center tabular" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/[^\d]/g, "").slice(0, 2))} />
            <span className="text-cell text-muted-foreground">m</span>
          </div>
        )}
      </Field>

      <Field label="Notes (optional)">
        {({ id }) => <Textarea id={id} rows={2} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />}
      </Field>

      {save.error && !linesError && !minutesError && <ErrorLine message={messageOf(save.error)} />}

      <div className="grid grid-cols-[1fr_auto_auto] gap-2">
        <Button type="submit" variant="primary" busy={save.isPending && save.variables === true} disabled={save.isPending && save.variables !== true}>
          Send report
        </Button>
        <Button variant="outline" busy={save.isPending && save.variables === false} disabled={save.isPending && save.variables !== false} onClick={() => save.mutate(false)}>
          Save draft
        </Button>
        <Button variant="ghost" disabled={save.isPending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
