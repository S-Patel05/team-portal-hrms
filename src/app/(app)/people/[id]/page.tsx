import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";
import { cityOf } from "@/components/shell/city";
import { ProfileHero } from "@/modules/org/components/profile-hero";
import { Section } from "@/components/shell/section";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePagePermission, can } from "@/platform/authz";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import { ownerRuleViolation } from "@/platform/authz/owner";
import { isAppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { addDaysToDate, todayIn, formatDate, zoneAbbreviation } from "@/platform/time";
import {
  getEmployeeRecord,
  getPayoutSummary,
  listAssets,
  listChecklistsForEmployee,
  listDocuments,
  listEmployeeOptions,
  listTemplates,
} from "@/modules/org/service";
import { EMPLOYMENT_TYPE_LABELS, WORK_LOCATION_LABELS, formatClock, formatShiftHours, formatWorkDays } from "@/modules/org/fields";
import { EmployeeForm, ScheduleForm } from "@/modules/org/components/employee-form";
import { PayoutPanel } from "@/modules/org/components/payout-panel";
import { AssetsPanel, DocumentsPanel } from "@/modules/org/components/documents-panel";
import { ChecklistsPanel } from "@/modules/org/components/checklist-panel";
import { AlternateEmails, LifecycleActions, PhotoUploader, RecordTabs } from "@/modules/org/components/record-bits";
import { LocalTime } from "@/modules/org/components/time-and-presence";
import { EntityActivity } from "@/modules/audit-ui/components/entity-activity";
import { loadCompanySettings } from "@/modules/settings/service";
import { listDevicesOf } from "@/modules/devices/service";
import { toDeviceItems } from "@/modules/devices/components/device-items";
import { DeviceList } from "@/modules/devices/components/device-list";

export const metadata = { title: "Employee record" };

export default async function EmployeeRecordPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab } = await searchParams;
  if (!isUuid(id)) notFound();
  const actor = await requirePagePermission("people.manage");
  const record = await getEmployeeRecord(actor, id).catch((e) => {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const e = record.employee;
  const [payout, documents, assets, checklists, templates, people, settings] = await Promise.all([
    getPayoutSummary(actor, id),
    listDocuments(actor, id),
    listAssets(actor, id),
    listChecklistsForEmployee(actor, id),
    listTemplates(actor),
    listEmployeeOptions(actor),
    loadCompanySettings(),
  ]);
  const devices = toDeviceItems(await listDevicesOf(actor, id), actor);
  const today = todayIn(actor.timezone);
  const isSelf = id === actor.employeeId;
  const nowIso = new Date().toISOString();
  const openChecklists = checklists.filter((c) => c.status === "open").length;
  const pseudonym = e.workName && e.workName.trim().toLowerCase() !== e.legalName.toLowerCase();
  const statusWord = e.status === "active" ? "active" : e.status === "inactive" ? "deactivated" : "archived";
  const standfirst = `${statusWord === "active" ? (e.dateOfJoining ? `Started ${formatDate(e.dateOfJoining)}` : "Active") : `${statusWord[0]!.toUpperCase()}${statusWord.slice(1)}`}${openChecklists ? `, ${openChecklists} open ${openChecklists === 1 ? "checklist" : "checklists"}` : ""}`;
  const progress = (kind: "onboarding" | "offboarding") => {
    const c = checklists.find((x) => x.kind === kind && x.status === "open");
    return c ? { done: c.items.filter((i) => i.completedAt).length, total: c.items.length } : null;
  };
  const onboarding = progress("onboarding");
  const offboarding = progress("offboarding");

  return (
    <>
      <ProfileHero
        name={e.displayName}
        photoUrl={e.photoUrl}
        breadcrumbs={
          <nav aria-label="Breadcrumb" className="mb-1 text-meta">
            <Link href="/people" className="inline-flex min-h-8 items-center font-medium text-ink-2 fine:hover:text-ink fine:hover:underline coarse:min-h-11">
              ‹ People
            </Link>
          </nav>
        }
        badges={
          <>
            {e.status !== "active" && <StatusBadge status={e.status === "inactive" ? "deactivated" : e.status} />}
            {onboarding && (
              <StatusBadge tone="info">
                Starting · {onboarding.done} of {onboarding.total} steps
              </StatusBadge>
            )}
            {offboarding && (
              <StatusBadge tone="wait">
                Leaving · {offboarding.done} of {offboarding.total} steps
              </StatusBadge>
            )}
            {e.legalNameNeedsReview && (
              <StatusBadge tone="wait" fix>
                Check legal name
              </StatusBadge>
            )}
          </>
        }
        line={
          <>
            {e.designation}
            <span className="text-ink-2">
              {" "}
              · {ROLE_LABELS[e.role]}
              {record.isOwner ? " and Owner" : ""}
            </span>
          </>
        }
        facts={
          <>
            <span className="tabular">{e.employeeCode}</span>
            <span aria-hidden>·</span>
            <span>{standfirst}</span>
            <span aria-hidden>·</span>
            <LocalTime
              timeZone={e.timezone}
              initialIso={nowIso}
              schedule={
                record.hours
                  ? { start: record.hours.start, end: record.hours.end, days: record.hours.days, timezone: record.hours.timezone }
                  : { start: record.schedule.startTime, end: record.schedule.endTime, days: record.schedule.workDays }
              }
              className="text-meta"
            />
          </>
        }
        actions={
          <>
            {can(actor, "roles.manage") && (
              <Button variant="outline" asChild>
                <Link href={`/admin/access?employee=${e.id}`}>
                  <ShieldCheck data-icon="inline-start" />
                  Role and access
                </Link>
              </Button>
            )}
            <LifecycleActions
              employeeId={e.id}
              name={e.displayName}
              status={e.status}
              isSelf={isSelf}
              blocked={{
                deactivate: ownerRuleViolation(actor, { id: e.id, role: e.role }, "deactivate", record.ownerEmployeeId),
                reactivate: ownerRuleViolation(actor, { id: e.id, role: e.role }, "reactivate", record.ownerEmployeeId),
              }}
            />
          </>
        }
      />

      <RecordTabs
        defaultTab={tab ?? "overview"}
        tabs={[
          {
            id: "overview",
            label: "Overview",
            content: (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[7fr_5fr]">
                <div className="min-w-0 space-y-5">
                  <Section title="Name" description="Legal name on slips, payroll and contracts; work name everywhere else." index={1}>
                    <KeyValueGrid
                      items={[
                        { label: "Work name", value: e.workName ?? `${e.legalName} · no separate work name` },
                        {
                          label: "Legal name",
                          value: e.legalNameNeedsReview ? (
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              {e.legalName} <StatusBadge tone="warning">Needs verification</StatusBadge>
                            </span>
                          ) : (
                            e.legalName
                          ),
                        },
                      ]}
                    />
                    <p className="mt-3 text-cell text-ink-muted">The legal name appears on salary slips, contracts and HR letters only.{pseudonym ? "" : " They work under their legal name."}</p>
                  </Section>
                  <Section title="Job" index={2}>
                    <KeyValueGrid
                      items={[
                        { label: "Job title", value: e.designation },
                        { label: "Department", value: e.department },
                        { label: "Employment", value: `${EMPLOYMENT_TYPE_LABELS[e.employmentType]} · ${WORK_LOCATION_LABELS[e.workLocation]}` },
                        { label: "Start date", value: e.dateOfJoining ? formatDate(e.dateOfJoining) : null },
                        { label: "Reports to", value: record.manager ? <Link className="rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink" href={`/people/${record.manager.id}`}>{record.manager.name}</Link> : null },
                        { label: "Time zone", value: `${cityOf(e.timezone)} time (${zoneAbbreviation(e.timezone)})` },
                        {
                          label: "Shift (attendance)",
                          value: record.hours ? (
                            <>
                              {formatShiftHours(record.hours, zoneAbbreviation(record.hours.timezone))}
                              <span className="block text-cell text-ink-muted">
                                {record.hours.name} · clock-in, lateness, EOD timing and the directory follow it.{" "}
                                <Link className="rounded-xs text-ink underline decoration-line-strong underline-offset-[0.2em]" href="/attendance/shifts">
                                  Manage shifts
                                </Link>
                              </span>
                            </>
                          ) : (
                            "No shift assigned"
                          ),
                        },
                        { label: "Contract hours", value: `${formatClock(record.schedule.startTime)} – ${formatClock(record.schedule.endTime)}, ${formatWorkDays(record.schedule.workDays)}` },
                        { label: "Last working day", value: record.schedule.lastWorkingDate ? formatDate(record.schedule.lastWorkingDate) : null },
                      ]}
                    />
                  </Section>
                  <Section title="Contact and emergency" index={3}>
                    <KeyValueGrid
                      items={[
                        { label: "Work email", value: e.workEmail },
                        { label: "Personal email", value: e.personalEmail },
                        { label: "Phone", value: e.phone },
                        { label: "Location", value: [e.city, e.country].filter(Boolean).join(", ") || null },
                        { label: "Address", value: e.address, wide: true },
                        { label: "Emergency contact", value: e.emergencyContactName ? `${e.emergencyContactName}${e.emergencyContactRelation ? ` (${e.emergencyContactRelation})` : ""}` : null },
                        { label: "Emergency phone", value: e.emergencyContactPhone },
                      ]}
                    />
                  </Section>
                </div>
                <div className="min-w-0 space-y-5">
                  <Section title="Photo" index={4}>
                    <PhotoUploader employeeId={e.id} name={e.displayName} src={e.photoUrl} size="lg" />
                  </Section>
                  <Section title="Teams" count={record.teams.length || undefined} index={5}>
                    {record.teams.length === 0 ? (
                      <p className="text-body text-ink-muted">
                        Not on a team yet.{" "}
                        <Link href="/teams" className="rounded-xs text-ink underline decoration-line-strong underline-offset-[0.2em]">
                          Add them from a team’s page
                        </Link>
                        .
                      </p>
                    ) : (
                      <Ledger>
                        {record.teams.map((t) => (
                          <LedgerRow
                            key={t.id}
                            href={`/teams/${t.id}`}
                            label={<span className="text-ink">{t.name}</span>}
                            value={<span className="text-cell text-ink-muted">{[t.isPrimary && "Primary", t.isLead && "Lead"].filter(Boolean).join(" · ") || "Member"}</span>}
                          />
                        ))}
                      </Ledger>
                    )}
                  </Section>
                  <Section title="Record" index={6}>
                    <KeyValueGrid
                      columns={1}
                      items={[
                        { label: "Created", value: <DateTimeText value={e.createdAt} timeZone={actor.timezone} /> },
                        { label: "Last updated", value: <DateTimeText value={e.updatedAt} timeZone={actor.timezone} /> },
                        e.deactivatedAt ? { label: "Deactivated", value: <DateTimeText value={e.deactivatedAt} timeZone={actor.timezone} /> } : null,
                      ].filter((x): x is NonNullable<typeof x> => x !== null)}
                    />
                  </Section>
                </div>
              </div>
            ),
          },
          {
            id: "edit",
            label: "Edit record",
            content: (
              <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
                <EmployeeForm
                  mode="edit"
                  employeeId={e.id}
                  legalNameNeedsReview={e.legalNameNeedsReview}
                  workEmailLocked={actor.role !== "super_admin"}
                  domain={settings.workspaceDomain}
                  managers={people.map((p) => ({ id: p.id, name: p.name, designation: p.designation }))}
                  initial={{
                    firstName: e.firstName,
                    lastName: e.lastName,
                    // A flagged (bootstrapped) record keeps the name they are known by as the work name
                    // when the People team corrects the legal name (BUILD-CONTRACT §9).
                    workName: e.workName ?? (e.legalNameNeedsReview ? e.displayName : ""),
                    workEmail: e.workEmail,
                    personalEmail: e.personalEmail ?? "",
                    phone: e.phone ?? "",
                    designation: e.designation,
                    department: e.department,
                    employmentType: e.employmentType,
                    workLocation: e.workLocation,
                    city: e.city ?? "",
                    country: e.country ?? "",
                    dateOfJoining: e.dateOfJoining,
                    dateOfBirth: e.dateOfBirth ?? "",
                    timezone: e.timezone,
                    reportingManagerId: e.reportingManagerId ?? "",
                    address: e.address ?? "",
                    emergencyContactName: e.emergencyContactName ?? "",
                    emergencyContactPhone: e.emergencyContactPhone ?? "",
                    emergencyContactRelation: e.emergencyContactRelation ?? "",
                    bio: e.bio ?? "",
                    pronouns: e.pronouns ?? "",
                  }}
                />
                <Section
                  title="Contract hours"
                  description={`In ${e.timezone}. HR record only; clock-in and the directory follow the attendance shift.`}
                  className="h-fit"
                >
                  <ScheduleForm employeeId={e.id} initial={{ startTime: record.schedule.startTime, endTime: record.schedule.endTime, workDays: record.schedule.workDays, note: record.schedule.note }} />
                </Section>
              </div>
            ),
          },
          {
            id: "payout",
            label: "Payout",
            content: (
              <Section title="Payout details" description="Where their salary is sent. Amounts live in Payroll.">
                <PayoutPanel employeeId={e.id} isSelf={isSelf} summary={payout} />
              </Section>
            ),
          },
          {
            id: "documents",
            label: "Documents",
            count: documents.length,
            content: (
              <div className="space-y-6">
                <DocumentsPanel employeeId={e.id} documents={documents} canManage timeZone={actor.timezone} />
                <Section title="Equipment" variant="plain">
                  <AssetsPanel employeeId={e.id} assets={assets} canManage />
                </Section>
              </div>
            ),
          },
          {
            id: "checklists",
            label: "Checklists",
            count: openChecklists || undefined,
            content: (
              <ChecklistsPanel
                employeeId={e.id}
                employeeName={e.displayName}
                checklists={checklists}
                viewerId={actor.employeeId}
                canManage
                people={people.map((p) => ({ id: p.id, name: p.name }))}
                templates={templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind }))}
                today={today}
                defaults={{ onboarding: e.dateOfJoining, offboarding: record.schedule.lastWorkingDate ?? addDaysToDate(today, 30) }}
                employeeActive={e.status === "active"}
              />
            ),
          },
          {
            id: "access",
            label: "Sign-in",
            content: (
              <div className="space-y-5">
                <Section title="Alternate Google sign-ins" description={`Personal Google accounts allowed to sign in as ${e.displayName}. Their work account (${e.workEmail}) always works while they’re active.`}>
                  <AlternateEmails employeeId={e.id} rows={record.alternateEmails} timeZone={actor.timezone} canManage canAdd={actor.role === "super_admin" && !actor.readOnly} />
                </Section>
                <Section
                  title="Connected browsers"
                  count={devices.filter((d) => d.state !== "revoked").length || undefined}
                  description={`The Chrome extension connections for ${e.displayName}. Disconnecting one stops it on its next request; deactivating ${e.displayName} disconnects them all.`}
                >
                  {devices.length > 0 ? (
                    <DeviceList items={devices} timeZone={actor.timezone} mode={isSelf ? "self" : "admin"} employeeId={e.id} />
                  ) : (
                    <p className="text-body text-ink-muted">No browser is connected with the Chrome extension.</p>
                  )}
                </Section>
              </div>
            ),
          },
          ...(can(actor, "audit.read")
            ? [
                {
                  id: "activity",
                  label: "Activity",
                  content: <EntityActivity actor={actor} entityType="employee" entityId={e.id} />,
                },
              ]
            : []),
        ]}
      />
    </>
  );
}
