import { Badge } from "@/components/ui/badge";
import type { VerificationRow } from "../model/assemble";

/** Mechanical quote check results: what stayed client-stated and what was downgraded, with why. */
export function VerificationSummary({ rows }: { rows: VerificationRow[] }) {
  if (!rows.length) return null;
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  const downgraded = rows.filter((r) => r.downgraded);
  const stated = n("exact") + n("elided") + n("fuzzy");
  return (
    <div className="space-y-2">
      <p className="max-w-[60ch] text-body text-ink">
        <span className="tabular">{stated}</span> client quotes verified against the original sources <span className="text-ink-muted">({n("exact")} exact, {n("elided")} shortened, {n("fuzzy")} with punctuation drift)</span>; <span className="tabular">{downgraded.length}</span> downgraded to inferred.
      </p>
      {downgraded.length > 0 && (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-cell text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">Downgraded quotes</summary>
          <ul className="mt-1">
            {downgraded.map((r, i) => (
              <li key={i} className="border-t border-line py-2 text-cell first:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">Inferred</Badge>
                  <span className="text-ink">{r.item}</span>
                  <span className="text-ink-muted">{r.section.replace("module:", "module ")}</span>
                </div>
                <p className="mt-1 text-ink-muted">{r.reason}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
