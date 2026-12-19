"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useShortcutHandler } from "@/platform/shortcuts/context";
import { captureAction } from "../actions";
import { WhenChip, useParsedWhen } from "./shared";

/** Quick add (ME-02, ME-05): one line, Enter. Time words become a due date shown as a chip first. */
export function TodoQuickAdd({ timeZone, compact, onAdded }: { timeZone: string; compact?: boolean; onAdded?: () => void }) {
  const router = useRouter();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [ignoreTime, setIgnoreTime] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const when = useParsedWhen(text, timeZone, !ignoreTime);

  useShortcutHandler("myspace.quick-add", () => inputRef.current?.focus(), !compact);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || pending) return;
    start(async () => {
      setError(null);
      const r = await captureAction({ kind: "todo", text, ignoreTime, when: when ? { date: when.date, time: when.explicitTime ? when.time : null, repeat: when.repeat } : null });
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      toast.success(r.data.message);
      setText("");
      setIgnoreTime(false);
      onAdded?.();
      router.refresh();
      inputRef.current?.focus();
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-2" aria-label="Add a private to-do">
      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-q`} className="sr-only">
          New to-do
        </label>
        <Input
          ref={inputRef}
          id={`${id}-q`}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value) setIgnoreTime(false);
          }}
          placeholder={compact ? "Add a private to-do…" : "Add a to-do, like “Call Ali 3pm”"}
          maxLength={300}
          autoComplete="off"
          aria-describedby={`${id}-chip ${id}-err`}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant={compact ? "tonal" : "primary"} aria-disabled={!text.trim() || pending || undefined} onClick={(e) => (!text.trim() || pending) && e.preventDefault()}>
          {pending ? <Spinner /> : <Plus aria-hidden />}
          Add
        </Button>
      </div>
      <div id={`${id}-chip`} aria-live="polite" className="min-h-0">
        {when && <WhenChip when={when} timeZone={timeZone} prefix={when.explicitTime ? "Due and reminds you" : "Due"} onClear={() => setIgnoreTime(true)} />}
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad-ink">
          <CircleAlert aria-hidden className="size-4" />
          {error}
        </p>
      )}
    </form>
  );
}
