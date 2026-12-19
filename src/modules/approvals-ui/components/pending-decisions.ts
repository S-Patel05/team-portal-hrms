"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { toastUndo } from "@/components/ui/sonner";
import { decideApprovalAction } from "../actions";

export type Decision = "approved" | "rejected";

interface Queued {
  id: string;
  decision: Decision;
  comment: string | null;
  timer: ReturnType<typeof setTimeout>;
  toastId: string | number;
}

const UNDO_MS = 8_000;

/**
 * "Decide and move on" (DIRECTION-V3 §8 moment 2, §11.4): Approve and Decline take effect after the
 * 8-second Undo window, so Undo really puts the request back exactly as it was (nothing was sent, no one
 * was told). The row leaves the list at once; Undo restores it in place. The decision is sent at the end
 * of the window, straight away if the page is hidden or left, and the result is reported if it fails.
 * The approvals kernel and its rules are unchanged: the same server action runs, only later.
 */
export function usePendingDecisions({ onSettled, onRestore }: { onSettled: () => void; onRestore: (id: string) => void }) {
  const queue = useRef(new Map<string, Queued>());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const settled = useRef(onSettled);
  const restore = useRef(onRestore);
  useEffect(() => {
    settled.current = onSettled;
    restore.current = onRestore;
  });

  const unhide = useCallback((id: string) => {
    setHidden((h) => {
      const n = new Set(h);
      n.delete(id);
      return n;
    });
  }, []);

  const send = useCallback(
    async (id: string) => {
      const q = queue.current.get(id);
      if (!q) return;
      queue.current.delete(id);
      clearTimeout(q.timer);
      try {
        const r = await decideApprovalAction({ requestId: id, decision: q.decision, comment: q.comment });
        if (!r.ok) {
          toast.error("Couldn’t save your decision", { description: `${r.error.message} The request is back in your list.` });
          unhide(id);
          restore.current(id);
          return;
        }
        settled.current();
      } catch {
        toast.error("Couldn’t save your decision", { description: "Check your connection. The request is back in your list." });
        unhide(id);
      }
    },
    [unhide],
  );

  const queueDecision = useCallback(
    (item: { id: string; title: string; requesterName: string }, decision: Decision, comment: string | null) => {
      setHidden((h) => new Set(h).add(item.id));
      const first = item.requesterName.split(" ")[0] ?? item.requesterName;
      const toastId = toastUndo(decision === "approved" ? "Request approved" : "Request declined", {
        description: decision === "approved" ? `${first} hears your answer in a few seconds.` : `${first} sees your reason in a few seconds.`,
        onUndo: () => {
          const q = queue.current.get(item.id);
          if (!q) return;
          clearTimeout(q.timer);
          queue.current.delete(item.id);
          unhide(item.id);
          restore.current(item.id);
        },
      });
      const timer = setTimeout(() => void send(item.id), UNDO_MS + 250);
      queue.current.set(item.id, { id: item.id, decision, comment, timer, toastId });
    },
    [send, unhide],
  );

  // Leaving the page or hiding the tab sends anything still waiting, so no decision is lost.
  useEffect(() => {
    const flush = () => {
      for (const id of [...queue.current.keys()]) {
        const q = queue.current.get(id);
        if (q) toast.dismiss(q.toastId);
        void send(id);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [send]);

  return { hidden, queueDecision, isQueued: (id: string) => queue.current.has(id) };
}
