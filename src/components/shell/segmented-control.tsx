"use client";

import { useRef, type KeyboardEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

/**
 * Segmented control (DIRECTION-V3 §9): for five options or fewer (Office / Remote, Full day / Half day,
 * views of one dataset). A radio group: arrow keys move and select, the selected option is a raised
 * surface with a 600 label, 44px tall on touch.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "default",
  disabled,
  className,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** Accessible name of the group ("Where are you working today?"). */
  label: string;
  size?: "default" | "lg";
  disabled?: boolean;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn("inline-flex gap-0.5 rounded-[var(--r-control)] bg-raised p-[3px] ring-1 ring-inset ring-line", size === "lg" ? "h-12" : "h-10 coarse:h-11", className)}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "kw-control inline-flex h-full flex-1 items-center justify-center gap-2 rounded-[9px] px-3.5 text-ui whitespace-nowrap transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-out",
              on ? "bg-surface font-semibold text-ink shadow-1" : "font-medium text-ink-2 fine:hover:text-ink",
            )}
          >
            {Icon && <Icon className="size-[1.125rem]" aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
