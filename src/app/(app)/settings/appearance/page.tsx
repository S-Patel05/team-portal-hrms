import { PageHeader } from "@/components/shell/page-header";
import { AppearanceSettings } from "@/components/shell/theme-preference";
import { requirePageActor } from "@/platform/authz";
import { PersonalSettingsNav } from "@/modules/settings/components/personal-settings-nav";
import { TextSizeSample } from "@/modules/settings/components/text-size-sample";

export const metadata = { title: "Appearance" };

/**
 * Settings → Appearance (SURFACE-GUIDE §15, DIRECTION-V3 §9 Appearance menu): Light · Dark · Match my
 * computer, High contrast, Large text with a live sample, Reduce motion and occasional celebrations.
 * Every signed-in person; changes apply at once and follow them to every device.
 */
export default async function AppearancePage() {
  await requirePageActor();
  return (
    <>
      <PageHeader title="Appearance" standfirst="How the portal looks for you. Changes apply at once, and your theme follows you to every device." />
      <PersonalSettingsNav current="appearance" />
      <div className="kw-settle grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]" style={{ "--i": 1 } as React.CSSProperties}>
        <section aria-labelledby="ap-title" className="kw-card p-5 md:p-6">
          <h2 id="ap-title" className="text-section text-ink">
            Theme and reading
          </h2>
          <p className="mt-1 mb-5 text-body text-ink-2">Light is the default. Pick Match my computer to follow your phone or laptop’s setting.</p>
          <AppearanceSettings />
        </section>
        <TextSizeSample />
      </div>
    </>
  );
}
