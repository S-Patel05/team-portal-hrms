"use client";

import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert } from "lucide-react";
import { TaskSquare } from "@/components/shell/glyphs";
import { setTodoDoneAction } from "../actions";
import { undoToast } from "./shared";

export interface GlanceRow {
  id: string;
  title: string;
  lateText: string | null;
}

/** Today's private to-dos on the Home card: tick one off right here (with Undo), or open it. */
export function GlanceRows({ rows }: { rows: GlanceRow[] }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [shown, hide] = useOptimistic(rows, (state, id: string) => state.filter((r) => r.id !== id));
  const done = (r: GlanceRow) =>
    start(async () => {
      hide(r.id);
      const res = await setTodoDoneAction({ id: r.id, done: true });
      if (!res.ok) return void toast.error(res.error.message);
      // A repeating to-do is done for this time and moves on to its next day.
      if (res.data.next) undoToast(`Done for now. Next: ${res.data.next}`, () => setTodoDoneAction({ id: r.id, done: false, rollBackTo: res.data.previousDue }), () => router.refresh());
      else undoToast("To-do done", () => setTodoDoneAction({ id: r.id, done: false }), () => router.refresh());
      router.refresh();
    });
  if (shown.length === 0) return null;
  return (
    <ul className="-mx-1 flex flex-col">
      {shown.map((r) => (
        <li key={r.id} className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 rounded-[10px] px-1 fine:hover:bg-raised">
          <button
            type="button"
            onClick={() => done(r)}
            aria-label={`Mark “${r.title}” done`}
            className="kw-press grid size-9 place-items-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-focus coarse:size-11"
          >
            <TaskSquare state="todo" />
          </button>
          <Link href={`/me?tab=todos&todo=${r.id}`} className="min-w-0 py-1.5 outline-none focus-visible:outline-2 focus-visible:outline-focus">
            <span className="block truncate text-body text-ink">{r.title}</span>
            {r.lateText && (
              <span className="inline-flex items-center gap-1 text-cell font-medium text-bad-ink">
                <CircleAlert aria-hidden className="size-3.5" />
                {r.lateText}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
