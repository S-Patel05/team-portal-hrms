import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { DateTimeText } from "@/components/shell/date-time-text";

import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePagePermission } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { todayIn } from "@/platform/time";
import { formatDate } from "@/platform/time/format";
import { assignableTargets, getItem, type ActionItemDetail, type ActionItemEventDTO } from "@/modules/tasks/service";
import { daysOverdue, STATUS_LABELS } from "@/modules/tasks/shared";
import { DueText, PriorityMark, StatusIcon } from "@/modules/tasks/components/item-meta";
import type { ActionItemStatus } from "@/modules/tasks/schema-constants";
import { History } from "lucide-react";
import { DiscussionPanel } from "@/modules/chat/components/discussion-panel";
import { ClaimButton, Comments, DeleteItemButton, EditItem, Links, ReassignControl, StateActionButton, StatusControl } from "@/modules/tasks/components/item-detail";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  return { title: "Task" };
}

/** The standfirst: state · priority · due · who holds it, as one sentence. */
function standfirst(item: ActionItemDetail, today: string, selfId: string) {
  const parts: string[] = [];
  const late = item.status !== "done" ? daysOverdue(item.dueDate, today) : 0;
  const due = !item.dueDate ? "no due date" : late > 0 ? `${late} ${late === 1 ? "day" : "days"} overdue` : item.dueDate === today ? "due today" : `due ${formatDate(item.dueDate, "weekday")}`;
  if (late > 0) parts.push(`This task is ${due}.`);
  if (item.isPersonal) parts.push("A personal task only you can see.");
  else if (item.assignee) parts.push(`${item.assignee.id === selfId ? "Assigned to you" : `Assigned to ${item.assignee.name}`}${item.team ? `, for ${item.team.name}` : ""}.`);
  else if (item.team) parts.push(`For ${item.team.name}. Nobody has taken it yet; anyone on the team can.`);
  if (item.status === "blocked" && item.blockedReason) parts.push(`Blocked on ${item.blockedReason}.`);
  return parts.join(" ");
}

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("tasks.self");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let item: ActionItemDetail;
  try {
    item = await getItem(actor, id);
  } catch (e) {
    if (isAppError(e) && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }
  const today = todayIn(actor.timezone);
  const targets = item.canManage ? await assignableTargets(actor) : { canAssign: false, employees: [], teams: [] };

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My work", href: "/tasks" }, { label: item.title.length > 48 ? `${item.title.slice(0, 47)}…` : item.title }]}
        title={item.title}
        standfirst={standfirst(item, today, actor.employeeId)}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <PriorityMark priority={item.priority} />
            <DueText dueDate={item.dueDate} status={item.status} today={today} />
          </span>
        }
        tools={
          <>
            <DeleteItemButton item={item} />
            <ClaimButton item={item} />
            <StateActionButton item={item} />
          </>
        }
      />

      {/* Record and conversation side by side (SURFACE-GUIDE §5): the task on the left, its ONE discussion
          on the right, sticky, so the conversation is always beside what it is about. Phones stack them. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0 space-y-6">
          <Section index={1} title="Status" description={item.canWork ? "Your end-of-day report lists this task tonight." : undefined}>
            <StatusControl item={item} />
          </Section>
          <Section index={2} title="Details">
            <EditItem item={item} today={today} />
          </Section>
          <WhoSection item={item} targets={targets} selfId={actor.employeeId} timeZone={actor.timezone} />
          <Section index={5} title="Linked work" description="Client projects, specs and requirements this task is about">
            <Links item={item} />
          </Section>
          <Section index={6} title="Activity" description={item.events.length ? undefined : "Nothing has happened yet."}>
            {item.events.length > 0 && (
              <details className="group" open={item.events.length <= 3}>
                <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-[8px] px-1 text-ui font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus coarse:min-h-11">
                  {item.events.length} small {item.events.length === 1 ? "update" : "updates"}
                </summary>
                <div className="mt-2">
                  <ActivityLog events={item.events} timeZone={actor.timezone} />
                </div>
              </details>
            )}
          </Section>
        </div>

        <aside aria-label="Discussion" className="min-w-0 space-y-6 lg:sticky lg:top-20">
          {item.isPersonal ? (
            <Section index={3} title="Notes" id="comments" description="Only you can see these." count={item.comments.length ? item.comments.length : undefined}>
              <Comments item={item} timeZone={actor.timezone} />
            </Section>
          ) : (
            // One place to talk about a task: the live discussion (CHAT-02). Older comments stay readable below it.
            <div id="comments" className="scroll-mt-20 space-y-6">
              <DiscussionPanel channelRef={`task:${item.id}`} selfId={actor.employeeId} timeZone={actor.timezone} description="Everyone on this task sees it. Type @ and a name to notify someone." />
              {item.comments.length > 0 && (
                <Section index={3} title="Earlier comments" description="Posted before this task had a discussion. Reply in the discussion above." count={item.comments.length}>
                  <Comments item={item} timeZone={actor.timezone} readOnly />
                </Section>
              )}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

function WhoSection({ item, targets, selfId, timeZone }: { item: ActionItemDetail; targets: Awaited<ReturnType<typeof assignableTargets>> | { canAssign: false; employees: never[]; teams: never[] }; selfId: string; timeZone: string }) {
  const actor = { timezone: timeZone };
  return (
    <>
          <Section index={4} title="Who">
            <dl className="ledger">
              <Fact label="Assigned to">
                {item.isPersonal ? (
                  "You · personal"
                ) : (
                  <span className="flex flex-col items-end gap-1">
                    {item.team && <span>{item.team.name}</span>}
                    {item.assignee ? (
                      <span className="inline-flex items-center gap-2">
                        <UserAvatar name={item.assignee.name} src={item.assignee.image} size="xs" />
                        {item.assignee.name}
                      </span>
                    ) : (
                      item.team && <span className="text-ink-2">Nobody yet</span>
                    )}
                  </span>
                )}
              </Fact>
              <Fact label="Assigned by">
                <span className="inline-flex items-center gap-2">
                  <UserAvatar name={item.creator.name} src={item.creator.image} size="xs" />
                  {item.creator.name}
                </span>
              </Fact>
              <Fact label="Created">
                <DateTimeText value={item.createdAt} timeZone={actor.timezone} format="datetime" showZone />
              </Fact>
              {item.completedBy && (
                <Fact label="Done">
                  <span className="text-right">
                    {item.completedBy.name} · <DateTimeText value={item.completedAt} timeZone={actor.timezone} format="datetime" />
                  </span>
                </Fact>
              )}
            </dl>
            {targets.canAssign && (
              <div className="mt-4 border-t border-line pt-4">
                <ReassignControl item={item} options={targets} selfId={selfId} />
              </div>
            )}
          </Section>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ledger-row">
      <dt className="text-body text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right text-body text-ink">{children}</dd>
    </div>
  );
}

function describe(e: ActionItemEventDTO): string {
  switch (e.kind) {
    case "created":
      return "created this task";
    case "status_changed":
      return e.toStatus ? `moved it to ${STATUS_LABELS[e.toStatus].toLowerCase()}` : "changed the status";
    case "assigned":
      return "reassigned it";
    case "claimed":
      return "took it";
    case "updated": {
      const fields = Array.isArray(e.meta.fields) ? (e.meta.fields as string[]) : [];
      const names: Record<string, string> = { title: "title", description: "details", priority: "priority", dueDate: "due date" };
      return fields.length ? `edited the ${fields.map((f) => names[f] ?? f).join(", ")}` : "edited it";
    }
    case "commented":
      return "commented";
    case "linked":
      return "linked related work";
    case "unlinked":
      return "removed a link";
    case "deleted":
      return "deleted it";
  }
}

/** Activity rail: rows on hairlines with the state's coloured icon for status changes, a quiet dot otherwise. */
function ActivityLog({ events, timeZone }: { events: ActionItemEventDTO[]; timeZone: string }) {
  if (!events.length) return <p className="text-body text-ink-muted">Nothing has happened yet.</p>;
  return (
    <ol className="ledger">
      {events.map((e) => {
        const to = e.kind === "status_changed" && e.toStatus ? (e.toStatus as ActionItemStatus) : null;
        return (
          <li key={e.id} className="ledger-row ledger-row--two">
            <div className="flex min-w-0 items-start gap-2.5">
              {to ? <StatusIcon status={to} className="mt-0.5" /> : <History aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-subtle" />}
              <div className="min-w-0">
                <p className="text-cell text-ink">
                  <span className="font-medium">{e.actorName ?? "System"}</span> <span className="text-ink-muted">{describe(e)}</span>
                </p>
                <DateTimeText value={e.at} timeZone={timeZone} format="relative" className="text-cell text-ink-muted" />
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
