"use client";

import { useEffect, useId, useState } from "react";
import { Check, FolderKanban, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { AREA_TILE } from "@/components/shell/area";
import { cn } from "@/lib/utils";
import { findLinkTargets } from "../actions";

export interface LinkTarget {
  id: string;
  name: string;
  clientName: string;
  href: string;
}

/**
 * "Link work" as a searchable picker (audit implication 12, SURFACE-GUIDE §5): type part of a project
 * or client name and pick it; nobody has to find and paste a page address. Results are the projects
 * the person can already open. `value` is the chosen page address; `onPick` gets the target (or null
 * to clear). The paste field stays available behind "Paste a page address instead" for specs and
 * single requirements.
 */
export function LinkPicker({ value, onPick, labelId }: { value: string; onPick: (t: LinkTarget | null) => void; labelId?: string }) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<LinkTarget[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await findLinkTargets({ q: q || undefined });
      if (cancelled) return;
      setLoading(false);
      if (r.ok) {
        setResults(r.data);
        setFailed(false);
      } else setFailed(true);
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
        <Input
          id={`${uid}-q`}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search projects or clients"
          aria-labelledby={labelId}
          aria-describedby={`${uid}-status`}
          className="pl-9"
          autoComplete="off"
        />
        {loading && <Spinner className="absolute top-1/2 right-3 -translate-y-1/2" />}
      </div>
      <p id={`${uid}-status`} className="sr-only" aria-live="polite">
        {loading ? "Searching" : results ? `${results.length} ${results.length === 1 ? "project" : "projects"} found` : ""}
      </p>
      {failed ? (
        <p className="text-meta text-bad-ink">Couldn’t load projects. Type again to retry.</p>
      ) : results && results.length === 0 ? (
        <p className="text-meta text-ink-2">{q ? "No project matches. Try the client’s name." : "You are not on a client project yet."}</p>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto" aria-label="Projects you can link">
          {(results ?? []).map((t) => {
            const picked = value === t.href;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onPick(picked ? null : t)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-[12px] border px-3 py-2 text-left outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
                    picked ? "border-action bg-[color-mix(in_oklab,var(--action-tint)_55%,var(--surface))]" : "border-line bg-surface fine:hover:border-line-strong",
                  )}
                >
                  <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-[28%]", AREA_TILE.blue)}>
                    <FolderKanban className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-semibold text-ink">{t.name}</span>
                    <span className="block truncate text-meta text-ink-2">{t.clientName}</span>
                  </span>
                  {picked && <Check aria-hidden className="size-4 shrink-0 text-action-ink" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
