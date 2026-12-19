import Link from "next/link";
import { notFound } from "next/navigation";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { EmptyState } from "@/components/shell/empty-state";
import { PresenceDot, UserAvatar } from "@/components/shell/user-avatar";
import { cityOf } from "@/components/shell/city";
import { requirePagePermission, can } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { getDirectoryProfile } from "@/modules/org/service";
import { EMPLOYMENT_TYPE_LABELS, WORK_LOCATION_LABELS, formatClock, formatWorkDays } from "@/modules/org/fields";
import { ProfileHero } from "@/modules/org/components/profile-hero";
import { formatDate, zoneAbbreviation } from "@/platform/time";
import { LocalTime, PresenceLabel } from "@/modules/org/components/time-and-presence";
import { MessageNode } from "@/modules/org/components/roster-bits";
import { isUuid } from "@/platform/ids";

export const metadata = { title: "Profile" };

const hhmm = (iso: string, tz: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(d);
};

export default async function DirectoryProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const actor = await requirePagePermission("people.read");
  const person = await getDirectoryProfile(actor, id).catch((e) => {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const isSelf = person.id === actor.employeeId;
  const nowIso = new Date().toISOString();
  const now = new Date(nowIso);
  const where = person.city ?? cityOf(person.timezone);
  const schedule = person.hours
    ? { start: person.hours.start, end: person.hours.end, days: person.hours.days, timezone: person.hours.timezone }
    : person.schedule
      ? { start: person.schedule.startTime, end: person.schedule.endTime, days: person.schedule.workDays }
      : undefined;
  const shift = schedule ? `${formatClock(schedule.start)} – ${formatClock(schedule.end)} ${zoneAbbreviation(schedule.timezone ?? person.timezone, now)}` : null;
  const presenceClause = person.presence
    ? `${person.presence.label}${person.presence.until ? ` until ${hhmm(person.presence.until, person.timezone)} ${zoneAbbreviation(person.timezone, now)}` : " now"}`
    : "no status yet";
  const standfirst = `In ${where}${person.manager ? `, reports to ${person.manager.name}` : ""}. ${presenceClause.replace(/^./, (c) => c.toUpperCase())}.`;
  const primary = person.teams.find((t) => t.isPrimary) ?? person.teams[0];

  const link = "rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink";

  return (
    <>
      <MessageNode email={person.email} name={person.name.split(" ")[0] ?? person.name} />
      <ProfileHero
        name={person.name}
        photoUrl={person.photoUrl}
        presence={person.presence ? <PresenceDot tone={person.presence.tone} label={person.presence.label} /> : undefined}
        breadcrumbs={
          <nav aria-label="Breadcrumb" className="mb-1 text-meta">
            <Link href="/directory" className="inline-flex min-h-8 items-center font-medium text-ink-2 fine:hover:text-ink fine:hover:underline coarse:min-h-11">
              ‹ Directory
            </Link>
          </nav>
        }
        line={
          <>
            {person.designation}
            {primary ? <span className="text-ink-2"> · {primary.name}</span> : null}
            {person.pronouns ? <span className="text-ink-2"> · {person.pronouns}</span> : null}
          </>
        }
        facts={<span>{standfirst}</span>}
        actions={
          <>
            {isSelf ? (
              <Button variant="outline" asChild>
                <Link href="/profile?tab=details">Edit my profile</Link>
              </Button>
            ) : can(actor, "people.manage") ? (
              <Button variant="outline" asChild>
                <Link href={`/people/${person.id}`}>Open employee record</Link>
              </Button>
            ) : null}
            <Button variant="primary" asChild>
              <a href={`mailto:${person.email}`}>
                <Mail data-icon="inline-start" />
                Message {person.name.split(" ")[0]}
              </a>
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[7fr_5fr]">
        <div className="min-w-0 space-y-5">
          <Section title="Work" description={primary ? `Primary team · ${primary.name}` : "No team yet"} index={1}>
            <Ledger>
              <LedgerRow
                label="Status"
                value={<PresenceLabel presence={person.presence} timeZone={person.timezone} className="text-body" />}
              />
              <LedgerRow label="Local time" value={<LocalTime timeZone={person.timezone} initialIso={nowIso} schedule={schedule} className="text-body" />} />
              <LedgerRow
                label="Shift"
                value={
                  shift ? (
                    <>
                      <span className="tabular">{shift}</span>
                      <span className="text-ink-muted">
                        {" "}
                        · {formatWorkDays(schedule?.days)}
                        {person.hours?.name ? ` · ${person.hours.name}` : ""}
                      </span>
                    </>
                  ) : (
                    <span className="text-ink-muted">Not set</span>
                  )
                }
              />
              {person.schedule?.note && <LedgerRow label="Note" value={person.schedule.note} />}
              <LedgerRow
                label="Teams"
                value={
                  person.teams.length === 0 ? (
                    <span className="text-ink-muted">No team</span>
                  ) : (
                    <span className="flex flex-wrap justify-end gap-x-3 gap-y-0.5 text-right">
                      {person.teams.map((t) => (
                        <Link key={t.id} href={`/teams/${t.id}`} className={link}>
                          {t.name}
                          {t.isLead ? <span className="text-ink-muted"> · lead</span> : null}
                        </Link>
                      ))}
                    </span>
                  )
                }
              />
              <LedgerRow label="Department" value={person.department} />
              <LedgerRow label="Works" value={`${EMPLOYMENT_TYPE_LABELS[person.employmentType]} · ${WORK_LOCATION_LABELS[person.workLocation]}`} />
              <LedgerRow label="Joined" value={formatDate(person.dateOfJoining)} />
              <LedgerRow label="Where" value={[person.city, person.country].filter(Boolean).join(", ") || `${cityOf(person.timezone)} · ${person.timezone}`} />
            </Ledger>
          </Section>

          {person.bio ? (
            <Section title="About" index={2}>
              <p className="max-w-[62ch] text-read whitespace-pre-line text-ink">{person.bio}</p>
            </Section>
          ) : (
            isSelf && (
              <EmptyState
                compact
                piece="node"
                title="Nothing about you yet."
                description="A line or two here tells colleagues what you work on and when to reach you."
                action={
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/profile?tab=details">Write it</Link>
                  </Button>
                }
              />
            )
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <Section title="Reporting line" count={person.reports.length ? `${person.reports.length} direct report${person.reports.length === 1 ? "" : "s"}` : undefined} index={3}>
            <Ledger>
              {person.manager ? (
                <LedgerRow
                  href={`/directory/${person.manager.id}`}
                  lines={2}
                  label={
                    <span className="flex items-center gap-2.5">
                      <UserAvatar name={person.manager.name} src={person.manager.photoUrl} size="xs" />
                      <span className="min-w-0">
                        <span className="block truncate text-ink">{person.manager.name}</span>
                        <span className="block truncate text-cell text-ink-muted">{person.manager.designation}</span>
                      </span>
                    </span>
                  }
                  value={<span className="text-cell text-ink-muted">Reports to</span>}
                />
              ) : (
                <LedgerRow label={<span className="text-ink-muted">Reports to</span>} value={<span className="text-ink-muted">No manager on record</span>} />
              )}
              {person.reports.map((r) => (
                <LedgerRow
                  key={r.id}
                  href={`/directory/${r.id}`}
                  label={
                    <span className="flex items-center gap-2.5">
                      <UserAvatar name={r.name} src={r.photoUrl} size="xs" />
                      <span className="truncate text-ink">{r.name}</span>
                    </span>
                  }
                  value={<span className="text-cell text-ink-muted">Direct report</span>}
                />
              ))}
            </Ledger>
            <p className="mt-3 text-cell text-ink-muted">
              <Link href="/org-chart" className={link}>
                Everyone’s reporting lines →
              </Link>
            </p>
          </Section>

          <Section title="Contact" index={4}>
            <Ledger>
              <LedgerRow
                label="Email"
                value={
                  <a href={`mailto:${person.email}`} className={link}>
                    {person.email}
                  </a>
                }
              />
              <LedgerRow
                label="Phone"
                value={
                  person.phone ? (
                    <a href={`tel:${person.phone.replace(/\s+/g, "")}`} className={`tabular ${link}`}>
                      {person.phone}
                    </a>
                  ) : (
                    <span className="text-ink-muted">Not shared</span>
                  )
                }
              />
              <LedgerRow label="Employee id" value={<span className="tabular">{person.code}</span>} />
              <LedgerRow label="Time zone" value={`${cityOf(person.timezone)} time (${zoneAbbreviation(person.timezone, now)})`} />
            </Ledger>
          </Section>
        </div>
      </div>
    </>
  );
}
