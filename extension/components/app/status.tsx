import { useEffect, useId, useRef, useState, type Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, X } from "lucide-react";
import type { StatusResponse, StatusView } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { afterChange, K } from "../data";
import { Button, IconButton } from "../ui/button";
import { cn } from "../ui/cn";
import { Dot, ErrorLine, Skeleton, type Tone } from "../ui/display";
import { Field, Input, Select } from "../ui/field";
import { useToast } from "../ui/toast";

export const PRESENCE_TONE: Record<StatusView["tone"], Tone> = { available: "success", busy: "danger", away: "warning", offline: "neutral" };

export function useStatus(enabled: boolean) {
  return useQuery({ queryKey: K.status, queryFn: () => api("statusGet"), enabled, refetchInterval: 120_000 });
}

/** The header's status pill: dot + word + chevron; opens the picker in place (no modal). */
export function StatusButton({
  status,
  open,
  onToggle,
  controls,
  buttonRef,
}: {
  status: StatusView | undefined;
  open: boolean;
  onToggle: () => void;
  controls: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  if (!status) return <Skeleton className="h-8 w-24 rounded-full" />;
  const tone = PRESENCE_TONE[status.tone];
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      title={status.message ? `${status.label}: ${status.message}` : `Your status: ${status.label}`}
      className={cn(
        "inline-flex h-8 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-full border border-border-strong bg-card pr-2 pl-2.5 text-cell font-medium text-foreground shadow-node transition-colors duration-150 hover:bg-muted",
        open && "bg-muted",
      )}
    >
      <Dot tone={tone} />
      <span className="truncate">{status.label}</span>
      <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-180")} />
      <span className="sr-only">Change your status</span>
    </button>
  );
}

/** Pick a status, an optional message and when it clears (EXT-03). */
export function StatusPicker({ id, data, onClose }: { id: string; data: StatusResponse; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const titleId = useId();
  const firstRef = useRef<HTMLInputElement>(null);
  const settable = data.options.some((o) => o.value === data.current.status);
  const [value, setValue] = useState(settable ? data.current.status : (data.options[0]?.value ?? "available"));
  const [message, setMessage] = useState(data.current.setBy === "you" ? (data.current.message ?? "") : "");
  const [expiry, setExpiry] = useState<string>("never");
  const [untilTime, setUntilTime] = useState("17:00");

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const save = useMutation({
    mutationFn: () =>
      api("statusSet", {
        body: {
          status: value as never,
          message: message.trim() || null,
          expiry: expiry as never,
          untilTime: expiry === "until_time" ? untilTime : null,
        },
      }),
    onSuccess: (next) => {
      qc.setQueryData(K.status, next);
      afterChange(qc);
      toast({ message: `Status set to ${next.current.label}.` });
      onClose();
    },
  });
  const clear = useMutation({
    mutationFn: () => api("statusClear"),
    onSuccess: (next) => {
      qc.setQueryData(K.status, next);
      afterChange(qc);
      toast({ message: "Status cleared. The portal sets it from your clock again." });
      onClose();
    },
  });
  const pending = save.isPending || clear.isPending;
  const err = save.error ?? clear.error;

  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="kw-enter border-b border-border bg-card px-4 pt-3 pb-4"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="text-sub text-foreground">
          Your status
        </h2>
        <IconButton label="Close" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <p className="text-cell text-muted-foreground">
        Now: <span className="font-medium text-foreground">{data.current.label}</span>
        {data.current.expiresText && ` · ${data.current.expiresText}`}
        {data.current.setBy !== "you" && ` · set by ${data.current.setBy === "clock" ? "your clock" : data.current.setBy === "leave" ? "your leave" : "The portal"}`}
      </p>

      <fieldset className="mt-3">
        <legend className="sr-only">Choose a status</legend>
        <div className="grid gap-1">
          {data.options.map((o, i) => {
            const on = o.value === value;
            return (
              <label
                key={o.value}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                  on ? "border-primary bg-signal-soft" : "border-transparent hover:bg-muted",
                )}
              >
                <input ref={i === 0 ? firstRef : undefined} type="radio" name={`${id}-status`} value={o.value} checked={on} onChange={() => setValue(o.value)} className="sr-only" />
                <Dot tone={PRESENCE_TONE[o.tone]} />
                <span className="min-w-0 flex-1">
                  <span className="block text-ui font-semibold text-foreground">{o.label}</span>
                  <span className="block text-2xs text-muted-foreground">{o.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-3 grid gap-3">
        <Field label="Message (optional)" error={fieldError(err, "message")}>
          {({ id: fid, describedBy, invalid }) => (
            <Input id={fid} aria-describedby={describedBy} aria-invalid={invalid || undefined} value={message} maxLength={100} placeholder="For example: In a client call until 3" onChange={(e) => setMessage(e.target.value)} />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Clear it" className={expiry === "until_time" ? "" : "col-span-2"}>
            {({ id: fid }) => (
              <Select id={fid} value={expiry} onChange={(e) => setExpiry(e.target.value)}>
                {data.expiryOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {expiry === "until_time" && (
            <Field label="At" error={fieldError(err, "untilTime")}>
              {({ id: fid, describedBy, invalid }) => (
                <Input id={fid} type="time" aria-describedby={describedBy} aria-invalid={invalid || undefined} value={untilTime} onChange={(e) => setUntilTime(e.target.value)} />
              )}
            </Field>
          )}
        </div>
      </div>

      {err && !fieldError(err, "message") && !fieldError(err, "untilTime") && <ErrorLine className="mt-3" message={messageOf(err)} />}

      <div className="mt-4 flex gap-2">
        <Button variant="primary" className="flex-1" busy={save.isPending} disabled={pending && !save.isPending} onClick={() => save.mutate()}>
          Save status
        </Button>
        {data.current.setBy === "you" && (
          <Button variant="outline" busy={clear.isPending} disabled={pending && !clear.isPending} onClick={() => clear.mutate()}>
            Clear
          </Button>
        )}
      </div>
    </section>
  );
}
