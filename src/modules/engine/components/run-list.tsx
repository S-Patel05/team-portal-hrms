import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { formatMicros } from "@/modules/ai/types";
import { RUN_KIND_LABELS, RUN_STATUS_LABELS, RUN_STATUS_TONES } from "../labels";
import type { RunListItem } from "../runs";

/**
 * Runs as ledger rows (DIRECTION.md §5.3): title · kind · who · when · state glyph + word.
 * A live run says what it is doing in the first person and draws the saving hairline along
 * its bottom instead of a spinner.
 */
export function RunList({ projectId, runs, timeZone, showCost }: { projectId: string; runs: RunListItem[]; timeZone: string; showCost: boolean }) {
  return (
    <Ledger>
      {runs.map((r) => {
        const active = r.status === "queued" || r.status === "running";
        const badge = <StatusBadge tone={RUN_STATUS_TONES[r.status]}>{RUN_STATUS_LABELS[r.status]}</StatusBadge>;
        return (
          <LedgerRow
            key={r.id}
            href={`/projects/${projectId}/runs/${r.id}`}
            lines={2}
            className="relative"
            label={<span className="max-sm:whitespace-normal">{r.title}</span>}
            meta={
              // Phones: the badge moves under the title so the title is not cut short.
              <span className="block whitespace-normal">
                {active ? (
                  <span className="text-ink">
                    {r.status === "queued" ? "Starting in a moment" : `AI is ${r.currentStep ? r.currentStep.replace(/^./, (c) => c.toLowerCase()) : "working on it"}`} · {r.progress}% done
                  </span>
                ) : (
                  <>
                    {RUN_KIND_LABELS[r.kind] ?? r.kind} · {r.requestedByName ?? "System"} · <DateTimeText value={r.createdAt} timeZone={timeZone} format="relative" />
                    {r.error && <span className="text-bad-ink"> · {r.error}</span>}
                  </>
                )}
                <span className="mt-1.5 block sm:hidden">{badge}</span>
              </span>
            }
            state={<span className="max-sm:hidden">{badge}</span>}
            value={showCost && r.spentMicros > 0 ? <span className="max-sm:hidden">{formatMicros(r.spentMicros)}</span> : undefined}
          >
            {active && <span className="kw-saving" aria-hidden />}
          </LedgerRow>
        );
      })}
    </Ledger>
  );
}
