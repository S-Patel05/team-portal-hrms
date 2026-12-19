import Link from "next/link";
import { Ban, ChevronRight, CircleAlert, CircleCheck, Clock3, FileCheck2, Inbox, ListChecks, NotebookPen, Wallet, type LucideIcon } from "lucide-react";
import type { Actor } from "@/platform/authz/actor";
import type { AreaHue } from "@/components/shell/area";
import { AreaTile } from "@/components/shell/area-tile";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { getDecidedByMe } from "@/modules/approvals-ui/service";
import { fmtListDay } from "@/platform/time/display";
import { attentionDigest, type AttentionItem, type AttentionTone } from "../service";
import { Celebration } from "./celebration";

/** Tone → badge (DIRECTION-V3 §4.4): red only when someone must act; golden = late or missing; blue = today. */
const TONE: Record<AttentionTone, { tone: StatusTone; word: string }> = {
  signal: { tone: "info", word: "Your decision" },
  danger: { tone: "bad", word: "Overdue" },
  warning: { tone: "wait", word: "Late" },
  neutral: { tone: "info", word: "Today" },
};

function look(i: AttentionItem): { icon: LucideIcon; hue: AreaHue } {
  if (i.key === "approvals") return { icon: Inbox, hue: "blue" };
  if (i.key === "blockers") return { icon: Ban, hue: "red" };
  if (i.key === "reviews") return { icon: FileCheck2, hue: "teal" };
  if (i.key.startsWith("eod")) return { icon: NotebookPen, hue: "indigo" };
  if (i.key === "slip-ack") return { icon: Wallet, hue: "lime" };
  if (i.key.startsWith("tasks")) return { icon: i.tone === "danger" ? CircleAlert : ListChecks, hue: "green" };
  return { icon: i.tone === "danger" ? CircleAlert : Clock3, hue: "sky" };
}

/** The badge's adjective for each kind of row (DIRECTION-V3 §4.4: an adjective, never a verb). */
function badgeFor(i: AttentionItem): { tone: StatusTone; word: string } {
  if (i.key === "approvals") return { tone: "wait", word: "Waiting for you" };
  if (i.key === "blockers") return { tone: "bad", word: "Blocked" };
  if (i.key === "tasks-overdue") return { tone: "bad", word: "Overdue" };
  if (i.key === "reviews") return i.tone === "danger" ? { tone: "bad", word: "Overdue" } : { tone: "info", word: "Assigned" };
  if (i.key === "eod-draft") return { tone: "neutral", word: "Draft" };
  if (i.key.startsWith("eod-")) return { tone: "wait", word: "Missing" };
  if (i.key === "tasks-today") return { tone: "info", word: "Due today" };
  if (i.key === "slip-ack") return { tone: "info", word: "To confirm" };
  return TONE[i.tone];
}

/** Plain words for the rows (DIRECTION-V3 §10): never "EOD" alone, counts carry their noun. */
function words(i: AttentionItem): { title: string; action: string } {
  if (i.key.startsWith("eod-") && i.key !== "eod-draft") return { title: i.label.replace(/^EOD missing for/, "End-of-day report missing for"), action: "Write report" };
  if (i.key === "eod-draft") return { title: "Today’s end-of-day report is still a draft", action: "Finish report" };
  if (i.key === "slip-ack") return { title: i.label, action: "Confirm" };
  return { title: i.count > 1 ? `${i.label} · ${i.count}` : i.label, action: i.action };
}

/**
 * "Needs your attention" (DIRECTION-V3 §9 Sentence row, SURFACE-GUIDE §3): up to five rows, most
 * urgent first. Each row: an area tile, line 1 names the thing, line 2 says what happened as a
 * sentence, a status badge, and one inline action. The whole row opens the item. Only things the
 * person can act on now (attentionDigest). `skip` drops what the hero already says (R2 "say it once").
 */
export async function AttentionLedger({ actor, skip = [], decider = false }: { actor: Actor; skip?: string[]; decider?: boolean }) {
  const { items: all } = await attentionDigest(actor);
  const items = all.filter((i) => !skip.includes(i.key)).slice(0, 5);
  // Inbox cleared (DIRECTION-V3 §8 moment 6): a decider with nothing left who decided something today
  // gets today's count and, once a day, the celebration.
  const now = new Date();
  const today = fmtListDay(now, actor.timezone);
  const clearedToday =
    decider && items.length === 0 && !all.some((i) => i.key === "approvals")
      ? await getDecidedByMe(actor, 60)
          .then((rows) => rows.filter((r) => r.decidedAt && fmtListDay(r.decidedAt, actor.timezone) === today).length)
          .catch(() => 0)
      : 0;
  return (
    <section aria-labelledby="attention-title" className="slab">
      <div className="flex items-center gap-3 px-5 pt-5 pb-2 md:px-6">
        <h2 id="attention-title" className="kw-sub flex-1 text-ink">
          Needs your attention
        </h2>
        <Link href="/inbox" className="kw-control inline-flex min-h-10 items-center gap-1 rounded-[10px] px-2.5 text-ui font-semibold text-action-ink fine:hover:bg-action-tint">
          Open Inbox <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      {items.length === 0 ? (
        <div className="relative flex items-center gap-4 px-5 pt-2 pb-6 md:px-6">
          {clearedToday > 0 && <Celebration onceKey={`inbox-cleared:${actor.employeeId}:${today}`} />}
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-[var(--r-tile)] bg-ok-bg text-ok-ink">
            <CircleCheck className="size-6" />
          </span>
          <div>
            <p className="font-voice text-[1.25rem] text-ink">You’re all caught up.</p>
            <p className="mt-0.5 text-ui font-normal text-ink-2">
              {clearedToday > 0
                ? `You decided ${clearedToday} ${clearedToday === 1 ? "request" : "requests"} today. New ones appear here first.`
                : "Requests, overdue tasks and missing reports appear here when they need you."}
            </p>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col pb-2">
          {items.map((i) => {
            const { icon, hue } = look(i);
            const { title, action } = words(i);
            const t = badgeFor(i);
            return (
              <li key={i.key} className="border-t border-line first:border-t-0">
                <Link
                  href={i.href}
                  className="group grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors duration-(--dur-hover) fine:hover:bg-[color-mix(in_oklab,var(--raised)_60%,transparent)] sm:grid-cols-[auto_minmax(0,1fr)_auto] md:px-6"
                >
                  <AreaTile icon={icon} hue={hue} size="md" />
                  <span className="min-w-0">
                    <span className="block text-row text-ink">{title}</span>
                    {i.meta && <span className="mt-0.5 block line-clamp-2 text-body text-ink-2">{i.meta}</span>}
                  </span>
                  <span className="col-start-2 flex items-center gap-3 sm:col-start-3">
                    <StatusBadge tone={t.tone}>{t.word}</StatusBadge>
                    <span className="inline-flex h-10 items-center rounded-[10px] border border-line-strong bg-surface px-3.5 text-ui font-semibold whitespace-nowrap text-ink shadow-1 transition-colors duration-(--dur-hover) group-hover:bg-raised">
                      {action}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function AttentionLedgerSkeleton() {
  return (
    <div aria-hidden className="slab">
      <div className="px-5 pt-5 pb-3 md:px-6">
        <span className="kw-bar h-4 w-44" />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-4 border-t border-line px-5 py-4 first:border-t-0 md:px-6">
          <span className="kw-bar size-10 rounded-[12px]" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="kw-bar w-2/3" />
            <span className="kw-bar w-1/2" />
          </span>
          <span className="kw-bar hidden h-10 w-20 rounded-[10px] sm:block" />
        </div>
      ))}
    </div>
  );
}
