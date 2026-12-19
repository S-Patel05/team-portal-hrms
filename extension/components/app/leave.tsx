import { useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, CalendarPlus, CircleAlert, TriangleAlert } from "lucide-react";
import type { LeaveBalancesResponse, LeaveRequestInput, LeaveRequestsResponse } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { earliestLeaveStart, formatDay, formatDays, todayIn } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { useOnline } from "../hooks";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Dot, Empty, ErrorLine, Group, Pill, SectionHead, Skeleton, type Tone } from "../ui/display";
import { Field, Input, Segmented, Select, Textarea } from "../ui/field";
import { useToast } from "../ui/toast";

type Balance = LeaveBalancesResponse["items"][number];
type Request = LeaveRequestsResponse["items"][number];
type Portion = "full" | "first_half" | "second_half";

const STATUS_TONE: Record<Request["status"], Tone> = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" };

const TYPE_TONES: Record<string, Tone> = { info: "info", warning: "warning", success: "success", neutral: "neutral", danger: "danger", destructive: "danger", ai: "ai", brand: "brand", signal: "brand" };

/** A leave type's colour: the portal stores a tone name ("info", "success"…); a hex value also works. */
function TypeDot({ color }: { color: string }) {
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
  return <Dot tone={TYPE_TONES[color] ?? "neutral"} />;
}

/** Leave balances, a request form and your requests with cancel (EXT-05). */
export function LeaveTab({ timeZone, origin }: { timeZone: string; origin: string }) {
  const balancesId = useId();
  const requestsId = useId();
  const [requesting, setRequesting] = useState(false);
  const balances = useQuery({ queryKey: K.leaveBalances, queryFn: () => api("leaveBalances") });
  const requests = useQuery({ queryKey: K.leaveRequests, queryFn: () => api("leaveRequests") });
  const today = todayIn(timeZone);

  return (
    <div className="grid gap-5">
      <section aria-labelledby={balancesId}>
        <SectionHead id={balancesId} title={`Your leave${balances.data ? ` in ${balances.data.year}` : ""}`}>
          {!requesting && (
            <Button variant="primary" size="sm" onClick={() => setRequesting(true)} disabled={!balances.data?.items.length}>
              <CalendarPlus aria-hidden />
              Request leave
            </Button>
          )}
        </SectionHead>
        {requesting && balances.data && <LeaveForm balances={balances.data.items} today={today} origin={origin} onClose={() => setRequesting(false)} />}
        {balances.isPending ? (
          <Group className="mt-2 p-3">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="mt-3 h-4 w-1/2" />
          </Group>
        ) : balances.isError ? (
          <ErrorLine className="mt-2" message={`Couldn’t load your balances. ${messageOf(balances.error)}`} onRetry={() => void balances.refetch()} />
        ) : balances.data.items.length === 0 ? (
          <Group className="mt-2">
            <Empty icon={CalendarDays} title="No leave types yet" body="Your admin sets up leave types in the portal." />
          </Group>
        ) : (
          <Group as="ul" className="mt-2">
            {balances.data.items.map((b) => (
              <li key={b.leaveTypeId} className="flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-0">
                <TypeDot color={b.color} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-ui font-semibold text-foreground">{b.name}</p>
                  <p className="text-2xs text-muted-foreground">
                    {b.unlimited ? "No yearly limit" : `${formatDays(b.usedDays)} used of ${formatDays(Math.max(b.entitlementDays, b.availableDays + b.usedDays + b.pendingDays))}`}
                    {b.pendingDays > 0 && ` · ${formatDays(b.pendingDays)} waiting for approval`}
                  </p>
                </div>
                <p className="shrink-0 text-right">
                  <span data-figure className="block text-sub text-foreground">
                    {b.unlimited ? "∞" : b.availableDays}
                  </span>
                  <span className="block text-2xs text-muted-foreground">{b.unlimited ? "available" : b.availableDays === 1 ? "day left" : "days left"}</span>
                </p>
              </li>
            ))}
          </Group>
        )}
      </section>

      <section aria-labelledby={requestsId}>
        <SectionHead id={requestsId} title="Your requests" count={requests.data?.items.filter((r) => r.status === "pending").length ?? null} />
        {requests.isPending ? (
          <Group className="mt-2 p-3">
            <Skeleton className="h-4 w-3/4" />
          </Group>
        ) : requests.isError ? (
          <ErrorLine className="mt-2" message={`Couldn’t load your requests. ${messageOf(requests.error)}`} onRetry={() => void requests.refetch()} />
        ) : requests.data.items.length === 0 ? (
          <Group className="mt-2">
            <Empty icon={CalendarDays} title="No requests this year" body="Requests you send appear here with their status." />
          </Group>
        ) : (
          <Group as="ul" className="mt-2">
            {requests.data.items.map((r) => (
              <RequestRow key={r.id} request={r} origin={origin} />
            ))}
          </Group>
        )}
      </section>
    </div>
  );
}

function RequestRow({ request: r, origin }: { request: Request; origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api("leaveCancel", { id: r.id, body: {} }),
    onSuccess: (res) => {
      toast({ message: res.message });
      setConfirming(false);
      afterChange(qc, K.leaveRequests, K.leaveBalances);
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });
  return (
    <li className="border-b border-border px-3 py-2.5 last:border-0">
      <div className="flex items-start gap-3">
        <span className="mt-1.5">
          <TypeDot color={r.color} />
        </span>
        <div className="min-w-0 flex-1">
          <a href={portalUrl(origin, r.href)} target="_blank" rel="noreferrer" className="text-ui font-semibold text-foreground hover:underline">
            {r.leaveTypeName}
          </a>
          <p className="text-cell text-muted-foreground">
            {r.periodText} · {formatDays(r.days)}
          </p>
        </div>
        <Pill tone={STATUS_TONE[r.status]}>{r.statusLabel}</Pill>
      </div>
      {r.canCancel &&
        (confirming ? (
          <div className="kw-enter mt-2 flex flex-wrap items-center gap-2 pl-5">
            <p className="w-full text-cell font-medium text-foreground">Cancel this request?</p>
            <Button variant="danger" size="sm" busy={cancel.isPending} onClick={() => cancel.mutate()}>
              Yes, cancel it
            </Button>
            <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <Button variant="link" className="mt-1 ml-5" onClick={() => setConfirming(true)}>
            Cancel request
          </Button>
        ))}
    </li>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function LeaveForm({ balances, today, origin, onClose }: { balances: Balance[]; today: string; origin: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const usable = balances.filter((b) => b.unlimited || b.availableDays > 0);
  const first = usable[0] ?? balances[0]!;
  const [typeId, setTypeId] = useState(first.leaveTypeId);
  // Start on the first day the type's notice period allows (no error before anyone typed).
  const [start, setStart] = useState(() => earliestLeaveStart(today, first.minNoticeDays));
  const [end, setEnd] = useState(() => earliestLeaveStart(today, first.minNoticeDays));
  const [portion, setPortion] = useState<Portion>("full");
  const [reason, setReason] = useState("");
  const type = balances.find((b) => b.leaveTypeId === typeId);
  const singleDay = start === end;

  const input = useMemo<LeaveRequestInput>(
    () => ({
      leaveTypeId: typeId,
      startDate: start,
      endDate: end < start ? start : end,
      startPortion: singleDay && type?.halfDayAllowed ? portion : "full",
      endPortion: singleDay && type?.halfDayAllowed ? portion : "full",
      reason: reason.trim() || null,
    }),
    [typeId, start, end, singleDay, type?.halfDayAllowed, portion, reason],
  );
  const debounced = useDebounced(input, 350);
  const preview = useQuery({
    queryKey: ["leave", "preview", debounced.leaveTypeId, debounced.startDate, debounced.endDate, debounced.startPortion],
    queryFn: () => api("leavePreview", { body: { ...debounced, reason: null } }),
    enabled: Boolean(debounced.startDate && debounced.endDate),
    staleTime: 30_000,
    retry: false,
  });

  const send = useMutation({
    mutationFn: () => api("leaveRequest", { body: input }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.leaveRequests, K.leaveBalances);
      onClose();
    },
  });

  const p = preview.data;
  // Send only on a check of exactly these dates (the check runs a moment after typing stops);
  // when the check itself fails, the portal still validates on send.
  const settled = debounced === input && !preview.isFetching;
  const online = useOnline();
  const blocked = !online || (!preview.isError && (!settled || !p || !p.ok || p.documentNeeded));
  const errors = p?.checks.filter((c) => c.level === "error") ?? [];
  const warnings = p?.checks.filter((c) => c.level === "warning") ?? [];

  return (
    <form
      className="kw-enter mt-2 grid gap-3 rounded-lg border border-border bg-card p-3 shadow-slab"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) send.mutate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <Field label="Type of leave" error={fieldError(send.error, "leaveTypeId")}>
        {({ id }) => (
          <Select
            id={id}
            value={typeId}
            onChange={(e) => {
              const next = balances.find((b) => b.leaveTypeId === e.target.value);
              setTypeId(e.target.value);
              const earliest = next ? earliestLeaveStart(today, next.minNoticeDays) : start;
              if (start < earliest) setStart(earliest);
              if (end < earliest) setEnd(earliest);
            }}
          >
            {balances.map((b) => (
              <option key={b.leaveTypeId} value={b.leaveTypeId} disabled={!b.unlimited && b.availableDays <= 0}>
                {b.name} · {b.unlimited ? "no limit" : `${b.availableDays} ${b.availableDays === 1 ? "day" : "days"} left`}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="From" hint={formatDay(start)} error={fieldError(send.error, "startDate")}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              type="date"
              aria-describedby={describedBy}
              value={start}
              onChange={(e) => {
                const v = e.target.value;
                setStart(v);
                if (end < v) setEnd(v);
              }}
            />
          )}
        </Field>
        <Field label="To" hint={formatDay(end < start ? start : end)} error={fieldError(send.error, "endDate")}>
          {({ id, describedBy }) => <Input id={id} type="date" aria-describedby={describedBy} value={end} min={start} onChange={(e) => setEnd(e.target.value)} />}
        </Field>
      </div>
      {singleDay && type?.halfDayAllowed && (
        <Segmented
          label="How much of the day"
          value={portion}
          onChange={setPortion}
          options={[
            { value: "full", label: "Whole day" },
            { value: "first_half", label: "First half" },
            { value: "second_half", label: "Second half" },
          ]}
        />
      )}
      <Field label="Reason (optional)" error={fieldError(send.error, "reason")}>
        {({ id }) => <Textarea id={id} rows={2} value={reason} maxLength={1000} placeholder="For example: family wedding" onChange={(e) => setReason(e.target.value)} />}
      </Field>

      <div aria-live="polite" className="min-h-6" data-preview-for={settled ? `${input.startDate}/${input.endDate}` : undefined}>
        {preview.isFetching && !p ? (
          <Skeleton className="h-4 w-2/3" />
        ) : preview.isError ? (
          <p className="text-cell text-muted-foreground">Couldn’t check these dates yet: {messageOf(preview.error)}</p>
        ) : p ? (
          <div className={cn("grid gap-1.5 rounded-sm px-3 py-2.5", p.ok ? "bg-muted" : "bg-destructive-soft")}>
            <p className="text-ui font-semibold text-foreground">
              {p.days > 0 ? `${formatDays(p.days)} of leave` : "No working days in these dates"}
              {!p.unlimited && p.balanceAfterDays !== null && p.ok && <span className="font-normal text-muted-foreground"> · {formatDays(p.balanceAfterDays)} left after this</span>}
            </p>
            {p.excluded.length > 0 && (
              <p className="text-2xs text-muted-foreground">
                Not counted: {p.excluded.map((x) => `${formatDay(x.date)} (${x.name ?? x.reason})`).join(", ")}
              </p>
            )}
            {errors.map((c) => (
              <p key={c.message} className="flex items-start gap-1.5 text-cell font-medium text-destructive">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {c.message}
              </p>
            ))}
            {warnings.map((c) => (
              <p key={c.message} className="flex items-start gap-1.5 text-cell text-warning">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {c.message}
              </p>
            ))}
            {p.documentNeeded && (
              <a href={portalUrl(origin, p.portalHref)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-cell font-medium text-signal-text hover:underline">
                This request needs a document. Finish it in the portal
                <ArrowUpRight aria-hidden className="size-4" />
              </a>
            )}
          </div>
        ) : null}
      </div>

      {send.error && !fieldError(send.error, "startDate") && !fieldError(send.error, "endDate") && <ErrorLine message={messageOf(send.error)} />}

      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="flex-1" busy={send.isPending} disabled={blocked}>
          Send request
        </Button>
        <Button variant="outline" disabled={send.isPending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
