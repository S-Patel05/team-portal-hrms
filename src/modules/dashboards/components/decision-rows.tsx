import { CalendarDays, CircleCheck, Scale, Users } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";
import type { Actor } from "@/platform/authz/actor";
import { getRequestDetail } from "@/modules/approvals-ui/service";
import { LEAVE_APPROVAL_TYPE } from "@/modules/leave/approvals";
import { fmtClock, fmtListDay } from "@/platform/time/display";
import { dayWords, isoRange } from "../format";
import { DecisionActions } from "./decision-actions";

export interface InboxLike {
  id: string;
  type: string;
  title: string;
  summary: string | null;
  typeLabel: string;
  requesterId: string;
  requesterName: string;
  requesterPhotoUrl: string | null;
  createdAt: Date | string;
}

interface Context {
  /** Line 1: who wants what. */
  sentence: string;
  /** Check lines, each a plain sentence with an icon. */
  checks: { icon: "dates" | "balance" | "overlap" | "clear"; text: string }[];
  what: string;
}

async function settle<T>(p: () => Promise<T>): Promise<T | null> {
  try {
    return await p();
  } catch {
    return null;
  }
}

/**
 * What a decider needs before Approve (SURFACE-GUIDE §3.3, audit implication "approvals with
 * context"): the dates, the balance before → after, and who else is already out on those days.
 * Read-only; every read is the decider's own permission check, and a read that is refused simply
 * leaves its line out.
 */
async function contextFor(actor: Actor, item: InboxLike, now: Date): Promise<Context> {
  const first = item.requesterName.split(" ")[0];
  const year = Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: actor.timezone }).format(now));
  if (item.type !== LEAVE_APPROVAL_TYPE) {
    return { sentence: item.title, checks: item.summary ? [{ icon: "dates", text: item.summary }] : [], what: item.typeLabel };
  }
  // One context for both places (approval detail and Home): the server-built decision context, so the
  // balance and "who else is away" lines never disagree. Overlap is the requester's own team.
  const detail = await settle(() => getRequestDetail(actor, item.id));
  const ctx = detail?.context?.kind === "leave" ? detail.context : null;
  const data = (detail?.request.data ?? {}) as { units?: number; startDate?: string; endDate?: string };
  const startDate = ctx?.startDate ?? data.startDate;
  const endDate = ctx?.endDate ?? data.endDate;
  if (!startDate || !endDate || (!ctx && typeof data.units !== "number")) {
    return { sentence: item.title, checks: item.summary ? [{ icon: "dates", text: item.summary }] : [], what: "Leave" };
  }
  const days = ctx?.days ?? data.units! / 2;
  const typeName = ctx?.leaveTypeName ?? "Leave";
  const checks: Context["checks"] = [];
  if (ctx?.balance && !ctx.balance.unlimited) {
    checks.push({ icon: "balance", text: `${dayWords(ctx.balance.before)} → ${dayWords(Math.max(ctx.balance.after, 0))} of ${typeName.toLowerCase()} left after this.` });
  }
  if (ctx) {
    const approved = ctx.teammatesOut.filter((t) => t.status === "approved");
    const waiting = ctx.teammatesOut.filter((t) => t.status === "pending");
    const named = (list: typeof approved) => {
      const names = list.slice(0, 2).map((t) => `${t.name} (${isoRange(t.from, t.to, year)})`);
      return `${names.join(" and ")}${list.length > 2 ? ` and ${list.length - 2} more` : ""}`;
    };
    if (approved.length > 0) {
      checks.push({ icon: "overlap", text: `${named(approved)} ${approved.length === 1 ? "is" : "are"} also away${waiting.length ? `, and ${waiting.length} more ${waiting.length === 1 ? "is" : "are"} waiting for an answer` : ""}.` });
    } else if (waiting.length > 0) {
      checks.push({ icon: "overlap", text: `${named(waiting)} ${waiting.length === 1 ? "has" : "have"} asked for some of these days too. Not approved yet.` });
    } else {
      checks.push({ icon: "clear", text: "Nobody else on the team is away on these days." });
    }
  }
  return {
    sentence: `${first} asked for ${typeName.toLowerCase()}, ${isoRange(startDate, endDate, year)} (${dayWords(days)}).`,
    checks,
    what: typeName,
  };
}

const ICON = { dates: CalendarDays, balance: Scale, overlap: Users, clear: CircleCheck } as const;

/**
 * Decision rows on Home (DIRECTION-V3 §9 Decision row): face, the request as a sentence, the check
 * lines, then Approve (tonal) and Decline (outline). Sits in the hero for leads and managers so the
 * first decisions are right under the sentence that announced them, on phones too (§11.7).
 */
export async function DecisionRows({ actor, items, now }: { actor: Actor; items: InboxLike[]; now: Date }) {
  const contexts = await Promise.all(items.map((i) => contextFor(actor, i, now)));
  const tz = actor.timezone;
  return (
    <ul className="flex flex-col gap-3" aria-label="Requests to decide">
      {items.map((item, n) => {
        const c = contexts[n]!;
        const at = new Date(item.createdAt);
        const asked = fmtListDay(at, tz) === fmtListDay(now, tz) ? `Asked today at ${fmtClock(at, tz)}` : `Asked ${fmtListDay(at, tz)}`;
        return (
          <li key={item.id} className="rounded-[var(--r-tile)] border border-line bg-surface p-4 shadow-1 md:p-5">
            <div className="flex items-start gap-3.5">
              <UserAvatar name={item.requesterName} src={item.requesterPhotoUrl} size="md" />
              <div className="min-w-0 flex-1">
                <p className="text-row text-ink">{c.sentence}</p>
                <p className="mt-0.5 text-meta text-ink-2">
                  {item.requesterName} · {asked}
                </p>
                {c.checks.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {c.checks.map((k) => {
                      const Icon = ICON[k.icon];
                      return (
                        <li key={k.text} className="flex items-start gap-2 text-ui font-normal text-ink">
                          <Icon aria-hidden className={k.icon === "overlap" ? "mt-0.5 size-4 shrink-0 text-wait-solid" : k.icon === "clear" ? "mt-0.5 size-4 shrink-0 text-ok-solid" : "mt-0.5 size-4 shrink-0 text-ink-2"} />
                          <span className="min-w-0">{k.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
            <div className="mt-4 sm:pl-[3.375rem]">
              <DecisionActions requestId={item.id} requesterName={item.requesterName.split(" ")[0]!} what={c.what} readOnly={actor.readOnly} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

