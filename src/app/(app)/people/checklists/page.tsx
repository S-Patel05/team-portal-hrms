import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePagePermission } from "@/platform/authz";
import { todayIn, formatDate } from "@/platform/time";
import { listOpenChecklists, listTemplates } from "@/modules/org/service";
import { NewTemplateForm, TemplateCard } from "@/modules/org/components/template-editor";
import { ChecklistMeter } from "@/modules/org/components/checklist-panel";

export const metadata = { title: "Onboarding and offboarding" };

export default async function ChecklistsPage() {
  const actor = await requirePagePermission("people.manage");
  const [open, templates] = await Promise.all([listOpenChecklists(actor), listTemplates(actor)]);
  const today = todayIn(actor.timezone);
  const onboarding = templates.filter((t) => t.kind === "onboarding");
  const offboarding = templates.filter((t) => t.kind === "offboarding");
  const joining = open.filter((c) => c.kind === "onboarding").length;
  const leaving = open.filter((c) => c.kind === "offboarding").length;
  const overdueTotal = open.reduce((n, c) => n + c.items.filter((i) => !i.completedAt && i.dueDate && i.dueDate < today).length, 0);
  const standfirst =
    open.length === 0
      ? "Nothing in progress. New people get an onboarding checklist automatically; offboarding starts from a person’s record."
      : `${joining} joining · ${leaving} leaving${overdueTotal ? ` · ${overdueTotal} ${overdueTotal === 1 ? "task is" : "tasks are"} overdue` : " · nothing overdue"}.`;

  return (
    <>
      <PageHeader breadcrumbs={[{ label: "People", href: "/people" }, { label: "Checklists" }]} title="Onboarding and offboarding" standfirst={standfirst} tools={<NewTemplateForm />} />
      <div className="space-y-8">
        <Section title="In progress" count={open.length || undefined} index={1}>
          {open.length === 0 ? (
            <EmptyState
              compact
              piece="stem"
              title="Nothing in progress."
              description="New employees get an onboarding checklist automatically. Start offboarding from a person’s record."
              action={
                <Link href="/people" className="rounded-xs text-ui text-ink underline decoration-line-strong underline-offset-[0.2em]">
                  Open people →
                </Link>
              }
            />
          ) : (
            <Ledger>
              {open.map((c) => {
                const overdue = c.items.filter((i) => !i.completedAt && i.dueDate && i.dueDate < today).length;
                const next = c.items.find((i) => !i.completedAt);
                return (
                  <LedgerRow
                    key={c.id}
                    href={`/people/${c.employeeId}?tab=checklists`}
                    lines={2}
                    label={
                      <span className="flex items-center gap-2.5">
                        <UserAvatar name={c.employeeName} src={c.photoFileId ? `/api/files/${c.photoFileId}/avatar` : null} size="xs" />
                        <span className="min-w-0">
                          <span className="block truncate text-ink">
                            {c.employeeName} <span className="text-cell text-ink-muted">· {c.designation}</span>
                          </span>
                          <span className="block truncate text-cell text-ink-muted">
                            {c.kind === "onboarding" ? "Joining" : "Leaving"} {formatDate(c.anchorDate)}
                            {next ? ` · next: ${next.title} · ${next.ownerName ?? next.ownerLabel}${next.dueDate ? ` · due ${formatDate(next.dueDate)}` : ""}` : " · every task done"}
                          </span>
                        </span>
                      </span>
                    }
                    state={overdue > 0 ? <StatusBadge tone="danger">{overdue} overdue</StatusBadge> : undefined}
                    value={<ChecklistMeter done={c.done} total={c.total} />}
                  />
                );
              })}
            </Ledger>
          )}
        </Section>

        <section aria-labelledby="tpl-title" className="kw-settle space-y-4" style={{ "--i": 2 } as React.CSSProperties}>
          <div className="border-b border-line-strong pb-2">
            <h2 id="tpl-title" className="kw-sub text-ink">
              Templates
            </h2>
            <p className="mt-0.5 text-cell text-ink-muted">Due dates count from the start date for onboarding and the last working day for offboarding.</p>
          </div>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <div className="space-y-4">
              <h3 className="kw-sub kw-sub--dense text-ink">Onboarding</h3>
              {onboarding.length === 0 ? <p className="text-body text-ink-muted">No onboarding templates. New hires get a single welcome task.</p> : onboarding.map((t) => <TemplateCard key={t.id} template={t} />)}
            </div>
            <div className="space-y-4">
              <h3 className="kw-sub kw-sub--dense text-ink">Offboarding</h3>
              {offboarding.length === 0 ? <p className="text-body text-ink-muted">No offboarding templates. Offboarding still adds equipment returns and deactivation.</p> : offboarding.map((t) => <TemplateCard key={t.id} template={t} />)}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
