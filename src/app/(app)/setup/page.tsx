import { Rocket } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { AreaTile } from "@/components/shell/area-tile";
import { requirePagePermission, can } from "@/platform/authz";
import { env } from "@/platform/env";
import { getLaunchOverview, welcomeAudience } from "@/modules/settings/launch/service";
import { LAUNCH_STEP_BY_ID, canActOnStep, minutesLabel, quickSuggestions } from "@/modules/settings/launch/steps";
import { LaunchHub, type HubStep } from "@/modules/settings/launch/components/launch-hub";

export const metadata = { title: "Launch the portal" };
export const dynamic = "force-dynamic";

/**
 * Launch the portal (Admin → Launch): the setup checklist for a clean company, Super Admin first.
 * Fourteen ordered steps, each with why it matters, a time estimate and "Skip for now"; each ticks itself
 * when its data exists. Progress is saved for the whole company (`launch_steps`).
 */
export default async function SetupPage() {
  const actor = await requirePagePermission("settings.manage");
  const { facts, summary } = await getLaunchOverview(actor);
  const permissions = [...actor.permissions.keys()];
  const canPeople = can(actor, "people.manage");
  const audience = canPeople ? await welcomeAudience(actor) : { waiting: [] };
  const steps: HubStep[] = summary.steps.map((s) => ({ ...s, canAct: canActOnStep(LAUNCH_STEP_BY_ID[s.id], permissions) }));
  const next = summary.next ? LAUNCH_STEP_BY_ID[summary.next] : null;
  const standfirst = summary.finished
    ? "The portal is set up. Skipped steps stay below, so you can finish them later."
    : summary.done === 0
      ? `Set up ${facts.company.name} in ${summary.total} short steps. ${minutesLabel(summary.minutesLeft)} in total. Start with step 1.`
      : `${summary.done} of ${summary.total} steps are done. Next: ${next?.title.toLowerCase() ?? "the last steps"}.`;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <AreaTile icon={Rocket} hue="gold" size="md" />
            Launch the portal
          </span>
        }
        standfirst={standfirst}
      />
      <LaunchHub
        steps={steps}
        summary={{ done: summary.done, skipped: summary.skipped, total: summary.total, next: summary.next, finished: summary.finished, minutesLeft: summary.minutesLeft }}
        suggestions={quickSuggestions(summary)}
        inline={{
          googleConfigured: facts.google.configured,
          googleRedirectUri: facts.google.redirectUri,
          appOrigin: new URL(env().BETTER_AUTH_URL ?? env().APP_URL).origin,
          extensionZip: facts.extension.zipAvailable,
          extensionIds: facts.extension.allowedIds,
          welcomeWaiting: audience.waiting.length,
          welcomeNever: audience.waiting.filter((w) => !w.welcomed).length,
          emailSending: facts.email.sending,
          canManagePeople: canPeople,
        }}
      />
    </>
  );
}
