import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Eye } from "lucide-react";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { TaskSquare } from "@/components/shell/glyphs";
import { DateTimeText } from "@/components/shell/date-time-text";
import { cityOf } from "@/components/shell/city";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { PERMISSION_DESCRIPTIONS, ROLE_LABELS } from "@/platform/authz/permissions";
import { todayIn, formatDate, zoneAbbreviation } from "@/platform/time";
import {
  getEmployeeRecord,
  getPayoutSummary,
  listAssets,
  listChecklistsForEmployee,
  listDocuments,
  listMyChecklistItems,
  listMyProfileChangeRequests,
} from "@/modules/org/service";
import {
  EMPLOYMENT_TYPE_LABELS,
  FIELD_LABELS,
  REQUESTABLE_FIELD_KEYS,
  SELF_EDITABLE_FIELD_KEYS,
  WORK_LOCATION_LABELS,
  formatClock,
  formatShiftHours,
  formatWorkDays,
  type RequestableField,
  type SelfEditableField,
} from "@/modules/org/fields";
import { PayoutPanel } from "@/modules/org/components/payout-panel";
import { AssetsPanel, DocumentsPanel } from "@/modules/org/components/documents-panel";
import { ChecklistCard } from "@/modules/org/components/checklist-panel";
import { PhotoUploader, RecordTabs } from "@/modules/org/components/record-bits";
import { LockedField, ProfileChangeRequestForm, SelfProfileForm } from "@/modules/org/components/profile-forms";
import { ProfileHero } from "@/modules/org/components/profile-hero";
import { PersonalSettingsNav } from "@/modules/settings/components/personal-settings-nav";

export const metadata = { title: "My profile" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePageActor();
  const canOpenPeople = can(actor, "people.manage");
  const { tab } = await searchParams;
  const id = actor.employeeId;
  const [record, payout, documents, assets, checklists, myTasks, requests] = await Promise.all([
    getEmployeeRecord(actor, id),
    getPayoutSummary(actor, id),
    listDocuments(actor, id),
    listAssets(actor, id),
    listChecklistsForEmployee(actor, id),
    listMyChecklistItems(actor),
    listMyProfileChangeRequests(actor),
  ]);
  const e = record.employee;
  const editable = record.selfEditableFields.filter((k): k is SelfEditableField => (SELF_EDITABLE_FIELD_KEYS as readonly string[]).includes(k));
  const lockedRequestable = REQUESTABLE_FIELD_KEYS.filter((k) => !editable.includes(k as SelfEditableField)) as RequestableField[];
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const values = Object.fromEntries(SELF_EDITABLE_FIELD_KEYS.map((k) => [k, str((e as Record<string, unknown>)[k])])) as Record<SelfEditableField, string>;
  const current = Object.fromEntries(REQUESTABLE_FIELD_KEYS.map((k) => [k, str((e as Record<string, unknown>)[k])]));
  const pendingRequests = requests.filter((r) => r.status === "pending");
  const hasPending = pendingRequests.length > 0;
  const today = todayIn(actor.timezone);
  const ownChecklists = checklists.filter((c) => c.status !== "cancelled");
  const permissions = [...actor.permissions.keys()].sort();
  const primaryTeam = record.teams.find((t) => t.isPrimary) ?? record.teams[0];
  const link = "rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink";

  return (
    <>
      <ProfileHero
        name={e.displayName}
        photoUrl={e.photoUrl}
        line={
          <>
            {e.designation}
            {primaryTeam ? <span className="text-ink-2"> · {primaryTeam.name}</span> : null}
          </>
        }
        facts={
          <>
            <span>{e.city ?? cityOf(e.timezone)}</span>
            <span aria-hidden>·</span>
            <span>{e.workEmail}</span>
            <span aria-hidden>·</span>
            <span>
              {ROLE_LABELS[actor.role]}
              {record.isOwner ? " and Owner" : ""}
            </span>
            {hasPending && (
              <>
                <span aria-hidden>·</span>
                <span className="font-semibold text-wait-ink">
                  {pendingRequests.length} {pendingRequests.length === 1 ? "change is" : "changes are"} waiting for the People team
                </span>
              </>
            )}
          </>
        }
        actions={
          <Button variant="outline" asChild>
            <Link href={`/directory/${id}`}>
              <Eye data-icon="inline-start" />
              See what colleagues see
            </Link>
          </Button>
        }
      />
      <PersonalSettingsNav current="profile" />
      <RecordTabs
        defaultTab={tab ?? "details"}
        tabs={[
          {
            id: "details",
            label: "Details",
            content: (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[7fr_5fr]">
                <div className="min-w-0 space-y-5">
                  <Section title="Your details" description={editable.length ? "You can change these yourself; colleagues see them in the directory." : undefined} index={1}>
                    <SelfProfileForm editable={editable} initial={values} />
                  </Section>
                  <Section title="Managed by the People team" description="Ask for a correction and it goes to their approval inbox." index={2}>
                    <dl className="mb-4">
                      <LockedField label="Legal name" value={e.legalName} />
                      {!editable.includes("workName") && <LockedField label="Work name" value={e.workName ?? `${e.legalName} · no separate work name`} />}
                      <LockedField label="Work email" value={e.workEmail} />
                      <LockedField label="Job title" value={e.designation} />
                      <LockedField label="Department" value={e.department} />
                      {lockedRequestable
                        .filter((k) => !["firstName", "lastName", "workName", "designation", "department"].includes(k))
                        .map((k) => (
                          <LockedField key={k} label={FIELD_LABELS[k] ?? k} value={k === "timezone" && current[k] ? `${cityOf(current[k])} time (${zoneAbbreviation(current[k])})` : k === "dateOfBirth" && current[k] ? formatDate(current[k], "long") : current[k] || null} />
                        ))}
                    </dl>
                    <p className="mb-4 text-cell text-ink-muted">The legal name appears on salary slips, contracts and HR letters only.</p>
                    <ProfileChangeRequestForm locked={lockedRequestable} current={current} hasPending={hasPending} />
                  </Section>
                </div>
                <div className="min-w-0 space-y-5">
                  <Section title="Photo" description="In the directory and beside your name." index={3}>
                    <PhotoUploader employeeId={id} name={e.displayName} src={e.photoUrl} />
                  </Section>
                  <Section title="Work" index={4}>
                    <Ledger>
                      <LedgerRow label="Works" value={`${EMPLOYMENT_TYPE_LABELS[e.employmentType]} · ${WORK_LOCATION_LABELS[e.workLocation]}`} />
                      <LedgerRow label="Started" value={e.dateOfJoining ? formatDate(e.dateOfJoining) : <span className="text-ink-muted">Not set</span>} />
                      <LedgerRow
                        label="Reports to"
                        value={
                          record.manager ? (
                            <Link href={`/directory/${record.manager.id}`} className={link}>
                              {record.manager.name}
                            </Link>
                          ) : (
                            <span className="text-ink-muted">No manager on record</span>
                          )
                        }
                      />
                      <LedgerRow
                        label="Shift"
                        value={
                          record.hours ? (
                            <>
                              <span className="tabular">{formatShiftHours(record.hours, zoneAbbreviation(record.hours.timezone))}</span>
                              <span className="text-ink-muted"> · {record.hours.name}</span>
                            </>
                          ) : (
                            <span className="tabular">
                              {formatClock(record.schedule.startTime)} – {formatClock(record.schedule.endTime)}, {formatWorkDays(record.schedule.workDays)}
                            </span>
                          )
                        }
                      />
                      <LedgerRow
                        label="Teams"
                        value={
                          record.teams.length ? (
                            <span className="flex flex-wrap justify-end gap-x-3 text-right">
                              {record.teams.map((t) => (
                                <Link key={t.id} href={`/teams/${t.id}`} className={link}>
                                  {t.name}
                                  {t.isPrimary ? <span className="text-ink-muted"> · primary</span> : null}
                                  {t.isLead ? <span className="text-ink-muted"> · lead</span> : null}
                                </Link>
                              ))}
                            </span>
                          ) : (
                            <span className="text-ink-muted">No team</span>
                          )
                        }
                      />
                    </Ledger>
                  </Section>
                  <Section title="What you can do in the portal" index={5}>
                    <p className="text-body text-ink">
                      You’re a {ROLE_LABELS[actor.role]}
                      {record.isOwner ? " and the Owner" : ""}.
                    </p>
                    <details className="mt-2 text-body">
                      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-[6px] text-ui font-semibold text-action-ink fine:min-h-8 fine:hover:underline">Show all {permissions.length} things you can do</summary>
                      <ul className="ledger mt-2">
                        {permissions.map((p) => (
                          <li key={p} className="flex min-h-9 items-center gap-2 text-cell text-ink">
                            <TaskSquare state="done" />
                            {PERMISSION_DESCRIPTIONS[p]}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </Section>
                </div>
              </div>
            ),
          },
          {
            id: "payout",
            label: "Payout",
            content: (
              <Section title="Payout details" description="Where your salary is sent. Amounts and slips are under My salary." index={1}>
                <PayoutPanel employeeId={id} isSelf summary={payout} />
              </Section>
            ),
          },
          {
            id: "documents",
            label: "Documents",
            count: documents.length,
            content: (
              <div className="space-y-6">
                <DocumentsPanel employeeId={id} documents={documents} canManage={false} timeZone={actor.timezone} />
                <Section title="Equipment with you" variant="plain">
                  <AssetsPanel employeeId={id} assets={assets} canManage={false} />
                </Section>
              </div>
            ),
          },
          {
            id: "checklists",
            label: "Checklists",
            count: myTasks.length || undefined,
            content: (
              <div className="space-y-5">
                {myTasks.length > 0 && (
                  <Section title="Tasks assigned to you" description="From onboarding and offboarding checklists you help run." index={1}>
                    <Ledger>
                      {myTasks.map((t) => {
                        const overdue = Boolean(t.dueDate && t.dueDate < today);
                        return (
                          <LedgerRow
                            key={t.id}
                            // The person's record needs people.manage; without it the row is plain text (no link to a 403).
                            href={canOpenPeople ? `/people/${t.employeeId}?tab=checklists` : undefined}
                            lines={2}
                            label={
                              <span className="flex items-center gap-2.5 text-ink">
                                <TaskSquare state={overdue ? "blocked" : "todo"} />
                                {t.title}
                              </span>
                            }
                            meta={`${t.kind === "onboarding" ? "Onboarding" : "Offboarding"} for ${t.employeeName}${t.dueDate ? ` · due ${formatDate(t.dueDate)}` : ""}`}
                            state={overdue ? <StatusBadge status="overdue" /> : undefined}
                          />
                        );
                      })}
                    </Ledger>
                  </Section>
                )}
                {ownChecklists.length === 0 && myTasks.length === 0 ? (
                  <EmptyState compact piece="stem" title="No checklists involve you right now." description="Onboarding and offboarding tasks assigned to you land here." />
                ) : (
                  ownChecklists.map((c) => <ChecklistCard key={c.id} checklist={c} viewerId={id} canManage={false} people={[]} today={today} />)
                )}
              </div>
            ),
          },
          {
            id: "requests",
            label: "Change requests",
            count: requests.length || undefined,
            content:
              requests.length === 0 ? (
                <EmptyState compact piece="stem" title="You haven’t asked for any profile changes." description="Requests for fields the People team manages are kept here with their decision." />
              ) : (
                <Section title="Change requests" count={requests.length} index={1}>
                  <Ledger>
                    {requests.map((r) => {
                      const changes = (r.data?.changes ?? {}) as Record<string, string | null>;
                      return (
                        <LedgerRow
                          key={r.id}
                          lines={2}
                          label={
                            <span className="text-ink">
                              {Object.entries(changes)
                                .map(([k, v]) => `${FIELD_LABELS[k] ?? k} → ${v ?? "cleared"}`)
                                .join(" · ")}
                            </span>
                          }
                          meta={
                            <>
                              Sent <DateTimeText value={r.createdAt} timeZone={actor.timezone} format="date" />
                            </>
                          }
                          state={<StatusBadge status={r.status} />}
                          action={
                            r.status === "pending" ? (
                              <Link href={`/approvals?tab=mine&request=${r.id}`} className={`text-cell ${link}`}>
                                Details
                              </Link>
                            ) : undefined
                          }
                        />
                      );
                    })}
                  </Ledger>
                </Section>
              ),
          },
        ]}
      />
    </>
  );
}
