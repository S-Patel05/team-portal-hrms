"use client";

import { TimeZonePicker, useCompanyZoneOptions } from "@/components/shell/time-zone-picker";
import { Fragment, useId, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Star, Archive, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { cn } from "@/lib/utils";
import { zonedInstant } from "@/platform/time";
import { archiveShiftAction, assignShiftAction, createShiftAction, setDefaultShiftAction, updateShiftAction } from "../actions";
import { useRegion } from "@/components/shell/region-context";
import { cityOf } from "@/components/shell/city";
import { officeZones } from "@/platform/region";

export interface ShiftDTO {
  id: string;
  name: string;
  description: string | null;
  timezone: string;
  startLocal: string;
  endLocal: string;
  workDays: number[];
  breakMinutes: number;
  graceLateMinutes: number;
  graceEarlyMinutes: number;
  isDefault: boolean;
  assignedCount: number;
}


const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function fmt(d: Date, tz: string) {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }).format(d);
}

/** The shift seen from each office zone (company settings) on two reference dates, so DST moves are visible. */
function ShiftPreview({ timezone, start, end }: { timezone: string; start: string; end: string }) {
  const region = useRegion();
  const zones = officeZones(region);
  const valid = /^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end) && start !== end;
  if (!valid) return null;
  const crosses = end <= start;
  const refs = ["2027-01-12", "2027-07-13"]; // winter and summer
  const views = refs.map((d) => {
    const s = zonedInstant(d, start, timezone);
    const e = zonedInstant(crosses ? new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : d, end, timezone);
    return { d, seen: zones.map((z) => ({ zone: z, text: `${fmt(s, z)} – ${fmt(e, z)}` })), hours: (e.getTime() - s.getTime()) / 3_600_000 };
  });
  return (
    <div className="border-l border-ink-muted pl-3 text-cell">
      <p className="font-medium">
        {views[0].hours} hours{crosses ? " · crosses midnight (counts on the start day)" : ""}
      </p>
      <dl className="mt-1.5 grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-0.5 text-ink-muted">
        {views.map((v, i) =>
          v.seen.map((x) => (
            <Fragment key={`${v.d}-${x.zone}`}>
              <dt>
                {i === 0 ? "January" : "July"}, {cityOf(x.zone)}
              </dt>
              <dd className="tabular">{x.text}</dd>
            </Fragment>
          )),
        )}
      </dl>
    </div>
  );
}

export function ShiftTemplateDialog({ shift, trigger }: { shift?: ShiftDTO; trigger: ReactNode }) {
  const id = useId();
  const region = useRegion();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(shift?.name ?? "");
  const [description, setDescription] = useState(shift?.description ?? "");
  const companyZones = useCompanyZoneOptions();
  const [timezone, setTimezone] = useState(shift?.timezone ?? region.defaultTimezone);
  const [startLocal, setStart] = useState(shift?.startLocal ?? "09:00");
  const [endLocal, setEnd] = useState(shift?.endLocal ?? "18:00");
  const [workDays, setWorkDays] = useState<number[]>(shift?.workDays ?? [1, 2, 3, 4, 5]);
  const [breakMinutes, setBreak] = useState(String(shift?.breakMinutes ?? 60));
  const [graceLate, setGraceLate] = useState(String(shift?.graceLateMinutes ?? 10));
  const [graceEarly, setGraceEarly] = useState(String(shift?.graceEarlyMinutes ?? 10));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      setErrors({});
      setFormError(null);
      const input = {
        name,
        description: description || null,
        timezone,
        startLocal,
        endLocal,
        workDays,
        breakMinutes: Number(breakMinutes),
        graceLateMinutes: Number(graceLate),
        graceEarlyMinutes: Number(graceEarly),
      };
      const r = shift ? await updateShiftAction({ ...input, id: shift.id }) : await createShiftAction(input);
      if (!r.ok) {
        setErrors(r.error.fieldErrors ?? {});
        setFormError(r.error.message);
        return;
      }
      toast.success(shift ? `Saved “${name}”. Past sessions keep the hours they were recorded against.` : `Created “${name}”.`);
      setOpen(false);
      router.refresh();
    });
  const err = (k: string) => errors[k]?.[0];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{shift ? `Edit ${shift.name}` : "New shift"}</DialogTitle>
          <DialogDescription>Times are in the shift’s own time zone. A shift worked from one office on another office’s hours should be anchored to that office’s zone, so it follows its daylight saving changes.</DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Late shift" required aria-invalid={Boolean(err("name"))} />
              {err("name") && <p role="alert" className="flex items-center gap-1.5 text-cell text-bad"><span className="glyph" data-shape="slash" aria-hidden />{err("name")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-tz`}>Time zone</Label>
              <TimeZonePicker id={`${id}-tz`} value={timezone} suggested={companyZones} invalid={Boolean(err("timezone"))} onChange={setTimezone} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-start`}>Starts</Label>
              <Input id={`${id}-start`} type="time" value={startLocal} onChange={(e) => setStart(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-end`}>Ends</Label>
              <Input id={`${id}-end`} type="time" value={endLocal} onChange={(e) => setEnd(e.target.value)} required aria-invalid={Boolean(err("endLocal"))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-break`}>Break, in minutes</Label>
              <Input id={`${id}-break`} type="number" min={0} max={240} value={breakMinutes} onChange={(e) => setBreak(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-gl`}>Minutes allowed late</Label>
              <Input id={`${id}-gl`} type="number" min={0} max={240} value={graceLate} onChange={(e) => setGraceLate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-ge`}>Minutes allowed early</Label>
              <Input id={`${id}-ge`} type="number" min={0} max={240} value={graceEarly} onChange={(e) => setGraceEarly(e.target.value)} />
            </div>
          </div>
          {err("endLocal") && <p role="alert" className="-mt-2 flex items-center gap-1.5 text-cell text-bad"><span className="glyph" data-shape="slash" aria-hidden />{err("endLocal")}</p>}
          <fieldset className="space-y-1.5">
            <legend className="text-ui text-ink">Working days</legend>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => {
                const n = i + 1;
                const on = workDays.includes(n);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setWorkDays((w) => (on ? w.filter((x) => x !== n) : [...w, n].sort()))}
                    className={cn("kw-control h-9 w-11 rounded-sm border text-ui transition-colors duration-(--dur-ui) ease-out coarse:h-11", on ? "border-line-strong bg-slab-2 text-ink" : "border-transparent text-ink-muted fine:hover:bg-wash fine:hover:text-ink")}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
            {err("workDays") && <p role="alert" className="flex items-center gap-1.5 text-cell text-bad"><span className="glyph" data-shape="slash" aria-hidden />{err("workDays")}</p>}
          </fieldset>
          <ShiftPreview timezone={timezone} start={startLocal} end={endLocal} />
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-desc`}>Notes (optional)</Label>
            <Textarea id={`${id}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={200} placeholder="Who works this shift and why." />
          </div>
          {formError && !Object.keys(errors).length && (
            <p role="alert" className="flex items-center gap-1.5 text-body text-bad"><span className="glyph" data-shape="slash" aria-hidden />
              {formError}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} aria-disabled={pending || undefined}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} variant="node" aria-disabled={pending || undefined}>
            {pending && <Spinner data-icon="inline-start" />}
            {shift ? "Save shift" : "Create shift"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ShiftRowActions({ shift }: { shift: ShiftDTO }) {
  const router = useRouter();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [, start] = useTransition();
  return (
    <>
      <div className="flex items-center justify-end gap-1">
        <ShiftTemplateDialog
          shift={shift}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label={`Edit ${shift.name}`}>
              <Pencil />
            </Button>
          }
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${shift.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              disabled={shift.isDefault}
              onSelect={() =>
                start(async () => {
                  const r = await setDefaultShiftAction({ id: shift.id });
                  if (!r.ok) return void toast.error(r.error.message);
                  toast.success(`“${shift.name}” is now the default shift.`);
                  router.refresh();
                })
              }
            >
              <Star />
              Make default
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" disabled={shift.isDefault} onSelect={() => setArchiveOpen(true)}>
              <Archive />
              Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={`Archive “${shift.name}”?`}
        description="It can no longer be assigned. Past sessions keep their recorded shift hours."
        confirmLabel="Archive shift"
        destructive
        onConfirm={async () => {
          const r = await archiveShiftAction({ id: shift.id });
          if (!r.ok) {
            toast.error(r.error.message);
            return false;
          }
          toast.success(`Archived “${shift.name}”.`);
          router.refresh();
        }}
      />
    </>
  );
}

export interface AssignmentRowDTO {
  id: string;
  name: string;
  code: string;
  designation: string;
  timezone: string;
  currentShiftId: string | null;
  currentFrom: string | null;
  upcoming: { shiftId: string; from: string } | null;
}

export function AssignShifts({ people, shifts, defaultShiftName, today }: { people: AssignmentRowDTO[]; shifts: { id: string; name: string }[]; defaultShiftName: string | null; today: string }) {
  const id = useId();
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [shiftId, setShiftId] = useState(shifts[0]?.id ?? "");
  const [from, setFrom] = useState(today);
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  const nameOf = (sid: string | null) => shifts.find((s) => s.id === sid)?.name ?? null;
  const shown = useMemo(() => people.filter((p) => !q || `${p.name} ${p.code} ${p.designation}`.toLowerCase().includes(q.toLowerCase())), [people, q]);
  const allShown = shown.length > 0 && shown.every((p) => selected.has(p.id));

  const assign = () =>
    start(async () => {
      const r = await assignShiftAction({ employeeIds: [...selected], shiftTemplateId: shiftId, effectiveFrom: from, note: null });
      if (!r.ok) return void toast.error(r.error.message);
      toast.success(`Assigned ${nameOf(shiftId)} to ${r.data.assigned} ${r.data.assigned === 1 ? "person" : "people"} from ${from}.`);
      setSelected(new Set());
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 border-b border-line pb-4 md:flex-row md:items-end">
        <div className="space-y-1.5 md:w-56">
          <Label htmlFor={`${id}-shift`}>Shift</Label>
          <Select value={shiftId} onValueChange={setShiftId}>
            <SelectTrigger id={`${id}-shift`} className="w-full">
              <SelectValue placeholder="Choose a shift" />
            </SelectTrigger>
            <SelectContent>
              {shifts.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-from`}>Starting</Label>
          <Input id={`${id}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <Button variant="outline" onClick={() => !(pending || selected.size === 0 || !shiftId) && assign()} aria-disabled={pending || selected.size === 0 || !shiftId || undefined} className="md:ml-auto">
          {pending && <Spinner data-icon="inline-start" />}
          Assign to {selected.size || "selected"} {selected.size === 1 ? "person" : "people"}
        </Button>
      </div>
      <div className="relative max-w-xs">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people…" aria-label="Search people" className="h-9 pl-8" />
      </div>
      <div>
        <div className="flex items-center gap-3 border-b border-line-strong py-2 text-colhead text-ink-muted">
          <Checkbox
            checked={allShown}
            onCheckedChange={(v) => setSelected((s) => new Set(v ? [...s, ...shown.map((p) => p.id)] : [...s].filter((x) => !shown.some((p) => p.id === x))))}
            aria-label="Select everyone shown"
          />
          <span className="flex-1">Person</span>
          <span className="hidden w-48 sm:block">Current shift</span>
          <span className="hidden w-44 md:block">Upcoming</span>
        </div>
        <ul className="divide-y divide-line">
          {shown.map((p) => {
            const checked = selected.has(p.id);
            return (
              <li key={p.id}>
                <label className={cn("flex min-h-10 cursor-pointer items-center gap-3 py-1.5 transition-colors duration-(--dur-ui) ease-out fine:hover:bg-wash", checked && "bg-slab-2")}>
                  <Checkbox checked={checked} onCheckedChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })} aria-label={`Select ${p.name}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-ink">{p.name}</span>
                    <span className="block truncate text-cell text-ink-muted">
                      {p.designation}
                    </span>
                  </span>
                  <span className="hidden w-48 truncate text-body text-ink sm:block">
                    {nameOf(p.currentShiftId) ?? <span className="text-ink-muted">{defaultShiftName ? `${defaultShiftName} (default)` : "None"}</span>}
                    {p.currentFrom && <span className="block text-cell text-ink-muted">since {p.currentFrom}</span>}
                  </span>
                  <span className="hidden w-44 truncate text-cell text-ink-muted md:block">{p.upcoming ? `${nameOf(p.upcoming.shiftId)} from ${p.upcoming.from}` : "—"}</span>
                </label>
              </li>
            );
          })}
          {shown.length === 0 && <li className="py-6 text-body text-ink-muted">No one matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
