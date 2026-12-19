import { PageHeader } from "@/components/shell/page-header";
import { cityOf } from "@/components/shell/city";
import { requirePageActor } from "@/platform/authz";
import { fmtClock } from "@/platform/time/display";
import { TIMEZONE_OPTIONS } from "@/modules/org/fields";
import { workFirstName } from "@/modules/org/names";
import { getMemberOnboarding, welcomeProfile } from "@/modules/settings/launch/service";
import { extensionZipPath } from "@/modules/settings/launch/facts";
import { WelcomeSteps } from "@/modules/settings/launch/components/welcome-steps";
import { APP_NAME } from "@/config/brand";

export const metadata = { title: "Welcome steps" };
export const dynamic = "force-dynamic";

/** First sign-in onboarding: profile and photo, alerts, the Chrome extension, three shortcuts, the tour. */
export default async function WelcomePage() {
  const actor = await requirePageActor();
  const [state, profile] = await Promise.all([getMemberOnboarding(actor), welcomeProfile(actor)]);
  const zone = TIMEZONE_OPTIONS.find((z) => z.value === profile.timezone)?.label ?? profile.timezone;
  const firstName = workFirstName({ firstName: "", lastName: "", displayName: profile.name });
  return (
    <>
      <PageHeader title={`Welcome to ${APP_NAME}, ${firstName}`} standfirst="A few short steps so the portal fits the way you work. Each one takes a minute or two. You can skip any of them." />
      <div className="max-w-3xl">
        <WelcomeSteps
          facts={state.facts}
          done={state.done}
          skipped={state.skipped}
          firstName={firstName}
          extensionZip={extensionZipPath() !== null}
          profile={{
            employeeId: actor.employeeId,
            name: profile.name,
            designation: profile.designation,
            department: profile.department,
            photoUrl: profile.photoUrl,
            zoneLabel: zone,
            localNow: `${fmtClock(new Date(), profile.timezone)} in ${cityOf(profile.timezone)} now`,
          }}
        />
      </div>
    </>
  );
}
