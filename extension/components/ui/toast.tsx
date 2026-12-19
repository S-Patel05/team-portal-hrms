import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "./cn";

export type ToastTone = "success" | "error" | "info";

export interface ToastInput {
  message: string;
  tone?: ToastTone;
  /** e.g. Undo. */
  action?: { label: string; onClick: () => void };
  /** Default 4 s; 10 s when there is an action (NOTES: Undo for 10 s). */
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastInput, "message" | "tone">> {
  id: number;
  action?: ToastInput["action"];
  durationMs: number;
}

const ToastContext = createContext<(t: ToastInput) => void>(() => undefined);

export function useToast(): (t: ToastInput) => void {
  return useContext(ToastContext);
}

const ICON = { success: CircleCheck, error: CircleAlert, info: Info } as const;
const ICON_TONE = { success: "text-success", error: "text-destructive", info: "text-info" } as const;

/** Toasts at the bottom of the panel: outcome icon + one sentence (+ Undo), at most three, announced politely. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    const item: ToastItem = { id, message: t.message, tone: t.tone ?? "success", action: t.action, durationMs: t.durationMs ?? (t.action ? 10_000 : 4000) };
    setItems((all) => [...all.slice(-2), item]);
  }, []);

  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-11 z-50 flex flex-col items-stretch gap-2 p-3">
        {items.map((t) => (
          <ToastRow key={t.id} item={t} onDone={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastRow({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const [hover, setHover] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (hover) return;
    const t = setTimeout(() => done.current(), item.durationMs);
    return () => clearTimeout(t);
  }, [hover, item.durationMs]);
  const Icon = ICON[item.tone];
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="kw-toast pointer-events-auto flex items-start gap-3 rounded-lg border border-border bg-popover px-3.5 py-3 text-popover-foreground shadow-lift"
    >
      <Icon aria-hidden className={cn("mt-0.5 size-[18px] shrink-0", ICON_TONE[item.tone])} />
      <p className="min-w-0 flex-1 text-cell font-medium">{item.message}</p>
      {item.action && (
        <button
          type="button"
          onClick={() => {
            item.action!.onClick();
            onDone();
          }}
          className="shrink-0 rounded-xs px-1 text-cell font-semibold text-signal-text hover:underline"
        >
          {item.action.label}
        </button>
      )}
      <button type="button" aria-label="Dismiss" onClick={onDone} className="-mr-1 shrink-0 rounded-xs p-0.5 text-subtle-foreground hover:text-foreground">
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}
