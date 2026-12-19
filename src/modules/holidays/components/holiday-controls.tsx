"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { CalendarPlus } from "lucide-react";
import { assignCalendarAction, confirmHolidayAction, createHolidayAction, deleteHolidayAction, updateHolidayAction } from "../actions";
import type { HolidayKind } from "../schema";
import { cn } from "@/lib/utils";

export interface HolidayFormValue {
  id?: string;
  calendarId: string;
  date: string;
  name: string;
  kind: HolidayKind;
  provisional: boolean;
  observedFor: string | null;
  source: string | null;
  note: string | null;
}

function affectedToast(title: string, affected: number, push?: (href: string) => void) {
  if (affected > 0) {
    toast.warning(title, {
      description: `${affected} approved leave ${affected === 1 ? "request now counts" : "requests now count"} differently. Review them under Calendar changes.`,
      action: push ? { label: "Review", onClick: () => push("/settings/leave/balances#calendar-changes") } : undefined,
    });
  } else {
    toast.success(title);
  }
}

/** Add or edit a holiday (LEAVE-06). */
export function HolidayDialog({ calendars, initial, trigger }: { calendars: { id: string; name: string }[]; initial?: HolidayFormValue; trigger?: React.ReactNode }) {
  const router = useRouter();
  const id = useId();
  const blank: HolidayFormValue = { calendarId: calendars[0]?.id ?? "", date: "", name: "", kind: "public", provisional: false, observedFor: null, source: null, note: null };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<HolidayFormValue>(initial ?? blank);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const editing = !!initial?.id;
  useMobileNode(!initial && !trigger ? { label: "Add holiday", icon: CalendarPlus, when: ["other"], onSelect: () => setOpen(true) } : null);

  const save = () =>
    start(async () => {
      setErrors({});
      setMessage(null);
      const payload = { calendarId: v.calendarId, date: v.date, name: v.name, kind: v.kind, provisional: v.provisional, observedFor: v.observedFor || null, source: v.source || null, note: v.note || null };
      const res = editing ? await updateHolidayAction({ ...payload, id: initial!.id! }) : await createHolidayAction(payload);
      if (!res.ok) {
        setErrors(res.error.fieldErrors ?? {});
        setMessage(res.error.message);
        return;
      }
      setOpen(false);
      affectedToast(editing ? "Holiday saved" : "Holiday added", res.data.affected, router.push);
      router.refresh();
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setV(initial ?? blank);
          setErrors({});
          setMessage(null);
        }
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="node" className={cn(open ? "hidden" : "hidden md:inline-flex")}>
            Add holiday
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${initial?.name}` : "Add a holiday"}</DialogTitle>
          <DialogDescription>Holidays are not counted as leave. Changing a date notifies everyone on that calendar; approved leave is only recounted when you apply it.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-cal`}>Calendar</Label>
            <Select value={v.calendarId} onValueChange={(c) => setV({ ...v, calendarId: c })}>
              <SelectTrigger id={`${id}-cal`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {calendars.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-date`}>Date off</Label>
            <Input id={`${id}-date`} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} aria-invalid={!!errors.date || undefined} />
            {errors.date && <p role="alert" className="text-cell text-bad">{errors.date[0]}</p>}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input id={`${id}-name`} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Eid ul Fitr" aria-invalid={!!errors.name || undefined} />
            {errors.name && <p role="alert" className="text-cell text-bad">{errors.name[0]}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-kind`}>Kind</Label>
            <Select value={v.kind} onValueChange={(k) => setV({ ...v, kind: k as HolidayKind })}>
              <SelectTrigger id={`${id}-kind`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="public">Public holiday</SelectItem>
                <SelectItem value="company">Company holiday</SelectItem>
                <SelectItem value="optional">Optional (still a working day)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-obs`}>
              Observed for <span className="font-normal text-ink-muted">· optional</span>
            </Label>
            <Input id={`${id}-obs`} type="date" value={v.observedFor ?? ""} onChange={(e) => setV({ ...v, observedFor: e.target.value || null })} />
          </div>
          <div className="flex items-start justify-between gap-4 sm:col-span-2">
            <div className="space-y-0.5">
              <Label htmlFor={`${id}-prov`}>Date to be confirmed</Label>
              <p className="text-cell text-ink-muted">For Islamic holidays until the moon-sighting committee announces the date.</p>
            </div>
            <Switch id={`${id}-prov`} checked={v.provisional} onCheckedChange={(c) => setV({ ...v, provisional: c })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-src`}>
              Source <span className="font-normal text-ink-muted">· optional</span>
            </Label>
            <Input id={`${id}-src`} value={v.source ?? ""} onChange={(e) => setV({ ...v, source: e.target.value })} placeholder="Cabinet Division notification, 18 March" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-note`}>
              Note <span className="font-normal text-ink-muted">· optional</span>
            </Label>
            <Textarea id={`${id}-note`} rows={2} value={v.note ?? ""} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </div>
        </div>
        {message && (
          <p role="alert" className="text-cell text-bad">
            {message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !v.name.trim() || !v.date}>
            {pending && <Spinner data-icon="inline-start" />}
            {editing ? "Save holiday" : "Add holiday"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function HolidayRowActions({ holiday, calendars }: { holiday: HolidayFormValue & { id: string }; calendars: { id: string; name: string }[] }) {
  const router = useRouter();
  const [confirmDate, setConfirmDate] = useState(holiday.date);
  return (
    <div className="flex items-center justify-end gap-2">
      {holiday.provisional && (
        <ConfirmDialog
          trigger={
            <Button variant="outline" size="sm">
              Confirm date
            </Button>
          }
          title={`Confirm ${holiday.name}`}
          description="Use the date announced by the moon-sighting committee. Everyone on this calendar is notified."
          confirmLabel="Confirm date"
          onConfirm={async () => {
            const res = await confirmHolidayAction({ id: holiday.id, date: confirmDate });
            if (!res.ok) {
              toast.error(res.error.message);
              return false;
            }
            affectedToast(`${holiday.name} confirmed`, res.data.affected, router.push);
            router.refresh();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`confirm-${holiday.id}`}>Announced date</Label>
            <Input id={`confirm-${holiday.id}`} type="date" value={confirmDate} onChange={(e) => setConfirmDate(e.target.value)} className="w-44" />
          </div>
        </ConfirmDialog>
      )}
      <HolidayDialog
        calendars={calendars}
        initial={holiday}
        trigger={
          <Button variant="outline" size="sm" aria-label={`Edit ${holiday.name}`}>
            Edit
          </Button>
        }
      />
      <ConfirmDialog
        trigger={
          <Button variant="outline" size="sm" className="text-bad fine:hover:bg-bad-soft" aria-label={`Remove ${holiday.name}`}>
            Remove
          </Button>
        }
        title={`Remove ${holiday.name}?`}
        description="It becomes a regular working day. People on this calendar are notified if the date is still ahead. Approved leave is not recounted until you apply it."
        confirmLabel="Remove holiday"
        destructive
        onConfirm={async () => {
          const res = await deleteHolidayAction({ id: holiday.id });
          if (!res.ok) {
            toast.error(res.error.message);
            return false;
          }
          affectedToast("Holiday removed", res.data.affected, router.push);
          router.refresh();
        }}
      />
    </div>
  );
}

export function CalendarAssignmentSelect({ employeeId, value, explicit, calendars, disabled }: { employeeId: string; value: string | null; explicit: boolean; calendars: { id: string; name: string }[]; disabled?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      value={explicit && value ? value : "auto"}
      disabled={pending || disabled}
      onValueChange={(v) =>
        start(async () => {
          const res = await assignCalendarAction({ employeeId, calendarId: v === "auto" ? null : v });
          if (!res.ok) {
            toast.error(res.error.message);
            return;
          }
          toast.success("Holiday calendar updated");
          router.refresh();
        })
      }
    >
      <SelectTrigger size="sm" className="w-52" aria-label="Holiday calendar">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">From country{!explicit && value ? ` (${calendars.find((c) => c.id === value)?.name ?? "default"})` : ""}</SelectItem>
        {calendars.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
