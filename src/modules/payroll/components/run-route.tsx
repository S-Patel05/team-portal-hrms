import type { CSSProperties, ReactNode } from "react";
import { Banknote, CircleCheck, Hourglass, Landmark, Send, type LucideIcon } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { formatInstantDate } from "@/platform/time/format";
import { RUN_FLOW, type RunStatus } from "../calc";

/**
 * A payroll month as one route line (DIRECTION-V3 §9 Route line + Stepper): six named steps, each
 * saying who acted and when once done, and who acts next while still to come. Line form: done is
 * solid with a tick, the live step is the ring (or striped "waiting" while it sits with someone
 * else), later steps are dashed. Presentation only: the states come straight from the run status.
 */

export interface RunMoments {
  status: RunStatus;
  preparedByName?: string | null;
  preparedAt?: Date | null;
  submittedAt?: Date | null;
  approvedByName?: string | null;
  approvedAt?: Date | null;
  fundedAt?: Date | null;
  disbursingAt?: Date | null;
  reconciledAt?: Date | null;
  publishedByName?: string | null;
  publishedAt?: Date | null;
  closedByName?: string | null;
  closedAt?: Date | null;
}

/** Each step, the status at which it counts as done, and who acts while it is still to come. */
const STEPS: { key: string; name: string; doneAt: RunStatus; next: string; nowWord: string; waits?: boolean }[] = [
  { key: "prepare", name: "Prepare", doneAt: "in_review", next: "Payroll prepares the lines", nowWord: "Check the lines" },
  { key: "approve", name: "Approve", doneAt: "approved", next: "Someone other than the preparer", nowWord: "Waiting for an approver", waits: true },
  { key: "money", name: "Money arrives", doneAt: "funded", next: "Funds are sent or set aside", nowWord: "Record the money that arrived" },
  { key: "pay", name: "Pay people", doneAt: "reconciled", next: "Payroll pays each person, with proof", nowWord: "Pay each person, with proof" },
  { key: "slips", name: "Send salary slips", doneAt: "published", next: "Everyone gets their slip", nowWord: "Check the balance, then publish" },
  { key: "close", name: "Close the month", doneAt: "closed", next: "After everyone confirms", nowWord: "Close when everyone confirms" },
];

export function runStations(r: RunMoments, timeZone: string): RouteStation[] {
  const at = RUN_FLOW.indexOf(r.status);
  const day = (d?: Date | null) => (d ? formatInstantDate(d, timeZone, "dayMonth") : null);
  const doneWhen: Record<string, string | null> = {
    prepare: [r.preparedByName, day(r.submittedAt ?? r.preparedAt)].filter(Boolean).join(" · ") || null,
    approve: [r.approvedByName, day(r.approvedAt)].filter(Boolean).join(" · ") || null,
    money: day(r.fundedAt),
    pay: day(r.reconciledAt),
    slips: [r.publishedByName, day(r.publishedAt)].filter(Boolean).join(" · ") || null,
    close: [r.closedByName, day(r.closedAt)].filter(Boolean).join(" · ") || null,
  };
  let liveSeen = false;
  return STEPS.map((s) => {
    const done = at >= RUN_FLOW.indexOf(s.doneAt);
    if (done) return { key: s.key, name: s.name, state: "done" as const, when: doneWhen[s.key] ?? "Done" };
    if (!liveSeen) {
      liveSeen = true;
      return { key: s.key, name: s.name, state: s.waits ? ("wait" as const) : ("now" as const), when: s.nowWord };
    }
    return { key: s.key, name: s.name, state: "todo" as const, when: s.next };
  });
}

export function RunRoute({ run, timeZone, className }: { run: RunMoments; timeZone: string; className?: string }) {
  return <RouteLine label="Payroll steps" stations={runStations(run, timeZone)} className={className} />;
}

const ICON: Record<RunStatus, LucideIcon> = {
  draft: Banknote,
  in_review: Hourglass,
  approved: Landmark,
  funded: Banknote,
  disbursing: Banknote,
  reconciled: Send,
  published: CircleCheck,
  closed: CircleCheck,
};

/**
 * The payroll hero: the page's one tinted zone. One sentence about where the month stands, one
 * support line, one action (filled only when this person can take the next step), then the route.
 */
export function PayrollHero({ status, sentence, support, action, footer, index = 1 }: { status: RunStatus | "none"; sentence: ReactNode; support?: ReactNode; action?: ReactNode; footer?: ReactNode; label?: string; index?: number }) {
  return (
    <section aria-labelledby="payroll-hero" className="kw-hero kw-settle overflow-hidden" style={{ "--i": index } as CSSProperties}>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:gap-5 md:p-7">
        <AreaTile icon={status === "none" ? CircleCheck : ICON[status]} hue="lime" size="lg" className="bg-surface" />
        <div className="min-w-0 flex-1">
          <h2 id="payroll-hero" className="kw-hero-sentence text-ink">
            {sentence}
          </h2>
          {support && <div className="mt-2 max-w-[66ch] text-body text-ink-2">{support}</div>}
          {action && <div className="mt-5 flex flex-wrap items-center gap-2">{action}</div>}
        </div>
      </div>
      {footer && <div className="border-t border-[color-mix(in_oklab,var(--action)_14%,var(--line))] px-5 pt-5 pb-4 md:px-7 md:pb-5">{footer}</div>}
    </section>
  );
}

/** The hero sentence and support line for a run in each state ("October payroll is waiting for approval."). */
export function runSentence(status: RunStatus, month: string): { sentence: string; next: string } {
  switch (status) {
    case "draft":
      return { sentence: `${month} payroll is a draft.`, next: "Check each person’s lines, then send it for approval." };
    case "in_review":
      return { sentence: `${month} payroll is waiting for approval.`, next: "Someone other than the person who prepared it must approve it." };
    case "approved":
      return { sentence: `${month} payroll is approved.`, next: "When the money arrives, record what was sent and what landed." };
    case "funded":
      return { sentence: `The money for ${month} has arrived.`, next: "Pay each person and keep the proof of each transfer." };
    case "disbursing":
      return { sentence: `${month} pay is going out.`, next: "Finish the transfers, then check that the balance adds up." };
    case "reconciled":
      return { sentence: `${month} payroll is ready to publish.`, next: "Everyone gets an email and sees their salary slip on Home." };
    case "published":
      return { sentence: `${month} salary slips are out.`, next: "Close the month once everyone has confirmed their pay arrived." };
    case "closed":
      return { sentence: `${month} payroll is closed.`, next: "Slips can still be corrected with a revision." };
  }
}
