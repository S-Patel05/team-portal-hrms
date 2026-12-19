import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { DashboardWidget } from "@/platform/dashboard";
import { EmptyState } from "@/components/shell/empty-state";
import { ReceiptTrail, type Receipt } from "@/components/shell/receipt-trail";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { getMyRequests } from "@/modules/approvals-ui/service";
import { LEAVE_APPROVAL_TYPE } from "@/modules/leave/approvals";
import { fmtClock, fmtListDay } from "@/platform/time/display";
import { Celebration } from "./components/celebration";

const STATUS: Record<string, { tone: StatusTone; word: string }> = {
  pending: { tone: "wait", word: "Waiting" },
  approved: { tone: "ok", word: "Approved" },
  rejected: { tone: "bad", word: "Declined" },
  cancelled: { tone: "neutral", word: "Cancelled" },
};

const RECENT_DAYS = 14;

/** The request's own title without the requester's name, which is the reader ("Annual leave, Mon 21 – Thu 24 Dec"). */
function plainTitle(title: string, name: string, typeLabel: string): string {
  const t = title.toLowerCase().startsWith(typeLabel.toLowerCase()) ? title.slice(typeLabel.length).replace(/^\s*[·:,]\s*/, "") : title;
  return ` · ${t}`
    .replace(new RegExp(`\\s*[·:,]\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(?=[·:,]|$)`), "")
    .replace(/:\s*,\s*/, ", ")
    .replace(/\s*·\s*$/, "")
    .replace(/^\s*·\s*/, "")
    .trim();
}

/**
 * "Your requests" on Home (SURFACE-GUIDE §3.1): what you asked for, each with its receipt trail
 * (Sent → Waiting for … → Approved / Declined) and a status badge, like messages people already
 * understand. A leave request approved in the last few days gets the one earned celebration
 * (DIRECTION-V3 §8, D3), once. "Seen" receipts need read data the requests do not record yet.
 */
export const myRequestsWidget: DashboardWidget = {
  id: "dashboards.my-requests",
  title: "Your requests",
  order: 112,
  size: "md",
  async render({ actor }) {
    const all = await getMyRequests(actor);
    const now = Date.now();
    const recent = all.filter((r) => r.status === "pending" || (r.decidedAt && now - new Date(r.decidedAt).getTime() < RECENT_DAYS * 86_400_000)).slice(0, 4);
    if (all.length === 0) {
      return (
        <WidgetFrame title="Your requests">
          <EmptyState compact piece="stem" title="No requests yet." description="Leave, clock-in fixes and expenses you send appear here with their answers." />
        </WidgetFrame>
      );
    }
    // Nothing open or recent: say so in one line rather than an old list.
    if (recent.length === 0) return null;
    const tz = actor.timezone;
    const when = (d: Date | string) => {
      const at = new Date(d);
      return fmtListDay(at, tz) === fmtListDay(new Date(), tz) ? `today at ${fmtClock(at, tz)}` : fmtListDay(at, tz);
    };
    const celebrate = recent.find((r) => r.type === LEAVE_APPROVAL_TYPE && r.status === "approved" && r.decidedAt && now - new Date(r.decidedAt).getTime() < 3 * 86_400_000);
    const first = actor.name.split(" ")[0];
    return (
      <WidgetFrame title="Your requests" more={{ href: "/approvals?tab=mine", label: "All requests" }}>
        <ul className="relative flex flex-col">
          {celebrate && <Celebration onceKey={`leave-approved:${celebrate.id}`} />}
          {recent.map((r) => {
            const s = STATUS[r.status] ?? { tone: "neutral" as StatusTone, word: r.status };
            const receipts: Receipt[] = [{ state: "sent", label: `Sent ${when(r.createdAt)}` }];
            if (r.status === "pending") receipts.push({ state: "sent", label: r.currentStepLabel ? `Waiting for ${r.currentStepLabel.toLowerCase()}` : "Waiting for a decision" });
            if (r.status === "approved" && r.decidedAt) receipts.push({ state: "approved", label: `Approved ${when(r.decidedAt)}` });
            if (r.status === "rejected" && r.decidedAt) receipts.push({ state: "declined", label: `Declined ${when(r.decidedAt)}. Open it to see why.` });
            return (
              <li key={r.id} className="border-t border-line first:border-t-0">
                <Link href={`/approvals?tab=mine&request=${r.id}`} className="group -mx-2 flex items-start gap-3 rounded-[var(--r-control)] px-2 py-3 transition-colors duration-(--dur-hover) fine:hover:bg-raised">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-row text-ink">{r.typeLabel}</span>
                      <StatusBadge tone={s.tone} size="sm">
                        {s.word}
                      </StatusBadge>
                    </span>
                    <span className="mt-0.5 block truncate text-ui font-normal text-ink-2">{plainTitle(r.title, actor.name, r.typeLabel)}</span>
                    <ReceiptTrail receipts={receipts} className="mt-2" />
                    {celebrate?.id === r.id && <span className="mt-2 block text-ui font-semibold text-ok">Enjoy your time off, {first}.</span>}
                  </span>
                  <ChevronRight aria-hidden className="mt-1 size-5 shrink-0 text-ink-3" />
                </Link>
              </li>
            );
          })}
        </ul>
      </WidgetFrame>
    );
  },
};
