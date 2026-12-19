import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { toMajorString } from "@/platform/money";
import { getPayrollSettings, listLineTypes, payrollAccess, previewSlipHtml } from "@/modules/payroll/service";
import { LineCatalogue, SlipAssets, SlipLayoutForm, VerifySlip } from "@/modules/payroll/components/slip-settings";
import { SlipPreview } from "@/modules/payroll/components/slip-preview";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";

export const metadata = { title: "Salary slip layout" };

export default async function PayrollSettingsPage() {
  const actor = await requirePageActor();
  const access = payrollAccess(actor);
  if (!access.staff) forbidden();
  const [settings, lines, preview] = await Promise.all([getPayrollSettings(actor), listLineTypes(actor, { includeArchived: true }), previewSlipHtml(actor)]);
  const canEdit = access.settings;
  const active = lines.filter((l) => !l.archived);
  const on = Object.values(settings.show).filter(Boolean).length;

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Payroll", href: "/payroll" }, { label: "Salary slip settings" }]}
        title="Salary slip settings"
        standfirst={`What every new salary slip shows: ${active.length} pay lines, ${on} of ${Object.keys(settings.show).length} sections, signed by ${settings.signatoryName}${settings.hasSignature ? " with a signature" : ""}${settings.hasStamp ? " and the company stamp" : ""}. Slips already sent never change.`}
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:items-start">
        <div className="space-y-5">
          <Section id="layout" title="Layout and wording" index={1}>
            <SlipLayoutForm
              canEdit={canEdit}
              initial={{
                slipTitle: settings.slipTitle,
                footerNote: settings.footerNote,
                signatoryName: settings.signatoryName,
                signatoryTitle: settings.signatoryTitle,
                hasSignature: settings.hasSignature,
                hasStamp: settings.hasStamp,
                show: settings.show,
                lopBasis: settings.lopBasis,
                rateDeviationBps: settings.rateDeviationBps,
                openingFloat: toMajorString(settings.openingFloat),
              }}
            />
          </Section>
          <Section id="assets" title="Signature and company stamp" description="Printed at the bottom of every new slip." index={2} contentClassName="slab__body pt-0">
            <SlipAssets hasSignature={settings.hasSignature} hasStamp={settings.hasStamp} canEdit={canEdit} />
          </Section>
        </div>
        <Section id="preview" title="Preview" description="The latest slip, shown with your current settings." index={3}>
          <SlipPreview html={preview} />
          <p className="mt-3 text-cell text-ink-muted">A preview only, not a real slip. One A4 page, exactly as the PDF prints.</p>
        </Section>
      </div>
      <Section id="catalogue" title="Pay lines" count={`${active.length} in use`} description="Every earning and deduction a person’s pay can use. Turning a line off keeps it on old slips." index={4} className="mt-5">
        <LineCatalogue canEdit={canEdit} lines={lines} />
      </Section>
      <Section id="verify" title="Check a salary slip is real" description="Use the slip number and the check code printed at the bottom of the slip." index={5} className="mt-5">
        <VerifySlip />
      </Section>
    </div>
  );
}
