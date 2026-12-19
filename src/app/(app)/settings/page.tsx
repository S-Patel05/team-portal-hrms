import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { cityOf } from "@/components/shell/city";
import { normalizeTimeZones } from "@/platform/region/zones";
import { requirePagePermission, can } from "@/platform/authz";
import { getCompanySettings } from "@/modules/settings/service";
import { LogoSettings, SettingsForm } from "@/modules/settings/components/settings-form";
import { EmailCard } from "@/modules/settings/components/email-card";
import { getEmailStatus } from "@/modules/settings/email";
import { SELF_EDITABLE_FIELD_KEYS, WEEKDAYS, formatClock, type SelfEditableField } from "@/modules/org/fields";

export const metadata = { title: "Company settings" };

function weekLabel(days: number[]) {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 0) return "no working days";
  const short = (d: number) => WEEKDAYS[d - 1]?.short ?? String(d);
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1);
  return contiguous && sorted.length > 2 ? `${short(sorted[0]!)}–${short(sorted[sorted.length - 1]!)}` : sorted.map(short).join(", ");
}

export default async function SettingsPage() {
  const actor = await requirePagePermission("settings.manage");
  const [s, emailStatus] = await Promise.all([getCompanySettings(actor), getEmailStatus(actor)]);
  const canHolidays = can(actor, "holidays.manage") || can(actor, "leave.manage");
  const zones = normalizeTimeZones(s.timeZones).map((z) => z.label ?? cityOf(z.id));
  const zoneText = zones.length === 0 ? "no time zones chosen yet (days count in UTC)" : zones.length === 1 ? zones[0] : `${zones.slice(0, -1).join(", ")} and ${zones[zones.length - 1]}`;
  const standfirst = `How ${s.name} works: ${zoneText}, ${s.payoutCurrency ? `${s.baseCurrency} paid out in ${s.payoutCurrency}` : s.baseCurrency}, ${weekLabel(s.workWeek)}, ${formatClock(s.defaultWorkStart)} to ${formatClock(s.defaultWorkEnd)}. Every change here is recorded in the audit log.`;
  return (
    <>
      <PageHeader title="Company settings" standfirst={standfirst} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="kw-settle min-w-0" style={{ "--i": 1 } as React.CSSProperties}>
          <SettingsForm
            initial={{
              name: s.name,
              legalName: s.legalName,
              tagline: s.tagline ?? "",
              contact: s.contact,
              workWeek: s.workWeek,
              timeZones: normalizeTimeZones(s.timeZones),
              baseCurrency: s.baseCurrency,
              payoutCurrency: s.payoutCurrency ?? "",
              workspaceDomain: s.workspaceDomain,
              fiscalYearStartMonth: s.fiscalYearStartMonth,
              selfEditableFields: s.selfEditableFields.filter((f): f is SelfEditableField => (SELF_EDITABLE_FIELD_KEYS as readonly string[]).includes(f)),
              defaultWorkStart: s.defaultWorkStart,
              defaultWorkEnd: s.defaultWorkEnd,
              defaultQuietStart: s.defaultQuietStart,
              defaultQuietEnd: s.defaultQuietEnd,
            }}
          />
        </div>
        <div className="min-w-0 space-y-5">
          <Section title="Logo" index={2}>
            <LogoSettings logoUrl={s.logoFileId ? `/api/files/${s.logoFileId}/avatar` : null} />
          </Section>
          <Section title="Email" description="Outgoing notification email. Credentials stay in the server environment and are never shown here." index={3}>
            <EmailCard status={emailStatus} timeZone={actor.timezone} myEmail={actor.email} />
          </Section>
          <Section tour="settings.calendars" title="Calendars" description="Public holiday calendars, including provisional dates you confirm later." index={4}>
            <Ledger>
              {canHolidays && <LedgerRow href="/settings/leave" label={<span className="text-ink">Holidays and leave policies</span>} value={<span aria-hidden className="text-ink-2">›</span>} />}
              <LedgerRow href="/leave/calendar" label={<span className="text-ink">Team leave calendar</span>} value={<span aria-hidden className="text-ink-2">›</span>} />
              <LedgerRow href="/admin/audit" label={<span className="text-ink">Audit log</span>} value={<span aria-hidden className="text-ink-2">›</span>} />
            </Ledger>
            <p className="mt-3 text-cell text-ink-muted">
              Roles and individual permissions live under{" "}
              <Link href="/admin/access" className="rounded-xs text-ink underline decoration-line-strong underline-offset-[0.2em]">
                Access and roles
              </Link>
              .
            </p>
          </Section>
        </div>
      </div>
    </>
  );
}
