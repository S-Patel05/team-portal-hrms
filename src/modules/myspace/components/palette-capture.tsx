"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, NotebookText, SquareCheck } from "lucide-react";
import { CommandGroup, CommandItem, CommandMeta } from "@/components/ui/command";
import { REPEAT_LABEL } from "../constants";
import { captureAction, deleteNoteAction, deleteReminderAction, deleteTodoAction } from "../actions";
import { describeWhen } from "../time";
import { UNDO_MS, useParsedWhen } from "./shared";

/** How long the words must stay still before the rows appear: longer than the people search takes. */
const SETTLE_MS = 450;

/** The query once it has stopped changing for `SETTLE_MS` (empty until then). */
function useSettled(text: string): string {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSettled(text), SETTLE_MS);
    return () => clearTimeout(t);
  }, [text]);
  return settled === text ? text : "";
}

/**
 * Quick capture in the command bar (ME-05): what you typed, as a private to-do, a reminder or a
 * note. The time the words were read as is shown on the row before you choose it (the confirmation
 * chip); choosing the row is the confirmation, and "without the time" keeps every word. The rows
 * appear once typing pauses and sit below real matches, so Enter on a half-typed search never
 * saves a stray to-do; every save has Undo. Hidden while viewing as someone.
 */
export function PaletteCapture({ query, timeZone, close }: { query: string; timeZone: string; close: () => void }) {
  const router = useRouter();
  const text = useSettled(query.trim());
  const when = useParsedWhen(text, timeZone, text.length >= 2);
  if (text.length < 2) return null;

  const title = when?.rest || text;
  const whenText = when ? `${describeWhen(when.at, timeZone)}${when.repeat !== "none" ? ` · ${REPEAT_LABEL[when.repeat]}` : ""}` : null;
  const clip = (s: string) => (s.length > 48 ? `${s.slice(0, 47)}…` : s);

  const capture = async (kind: "todo" | "note" | "reminder", opts: { ignoreTime?: boolean } = {}) => {
    close();
    if (kind === "reminder" && !when) {
      router.push("/me?tab=reminders&new=1");
      return;
    }
    const r = await captureAction({
      kind,
      text,
      ignoreTime: opts.ignoreTime ?? false,
      when: when && kind !== "note" && !opts.ignoreTime ? { date: when.date, time: kind === "reminder" || when.explicitTime ? when.time : null, repeat: when.repeat } : null,
    });
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    const tab = kind === "todo" ? "todos" : kind === "note" ? "notes" : "reminders";
    const id = r.data.id;
    toast.success(r.data.message, {
      duration: UNDO_MS,
      action: {
        label: "Undo",
        onClick: async () => {
          const undo = kind === "todo" ? await deleteTodoAction({ id }) : kind === "note" ? await deleteNoteAction({ id }) : await deleteReminderAction({ id });
          if (!undo.ok) toast.error(undo.error.message);
          router.refresh();
        },
      },
      cancel: { label: "Open", onClick: () => router.push(`/me?tab=${tab}${kind === "note" ? `&note=${id}` : kind === "todo" ? `&todo=${id}` : `&r=${id}`}`) },
    });
    router.refresh();
  };

  return (
    <CommandGroup heading="Add to My space (only you see it)" forceMount>
      <CommandItem value="capture:todo" forceMount onSelect={() => void capture("todo")}>
        <SquareCheck />
        <span className="min-w-0 truncate">Add to-do: “{clip(title)}”</span>
        <CommandMeta>{whenText ?? "no date"}</CommandMeta>
      </CommandItem>
      {when && (
        <CommandItem value="capture:todo-words" forceMount onSelect={() => void capture("todo", { ignoreTime: true })}>
          <SquareCheck />
          <span className="min-w-0 truncate">Add to-do: “{clip(text)}”</span>
          <CommandMeta>without the time</CommandMeta>
        </CommandItem>
      )}
      <CommandItem value="capture:reminder" forceMount onSelect={() => void capture("reminder")}>
        <AlarmClock />
        <span className="min-w-0 truncate">Remind me: “{clip(title)}”</span>
        <CommandMeta>{whenText ?? "add a time"}</CommandMeta>
      </CommandItem>
      <CommandItem value="capture:note" forceMount onSelect={() => void capture("note")}>
        <NotebookText />
        <span className="min-w-0 truncate">Save as note: “{clip(text)}”</span>
      </CommandItem>
    </CommandGroup>
  );
}
