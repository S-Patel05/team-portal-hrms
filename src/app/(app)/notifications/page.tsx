import { requirePageActor } from "@/platform/authz";
import { getNotificationSettings } from "@/modules/notifications-ui/service";
import { NotificationsView } from "@/modules/notifications-ui/components/notifications-view";
import { createReminderAction } from "@/modules/myspace/actions";
import { canUseMySpace } from "@/modules/myspace/access";

export const metadata = { title: "Inbox" };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePageActor();
  const { tab } = await searchParams;
  const settings = await getNotificationSettings(actor);
  return (
    <NotificationsView
      employeeId={actor.employeeId}
      timeZone={actor.timezone}
      initialTab={tab ?? "inbox"}
      categories={settings.categories.map((c) => ({ category: c.category, label: c.label, description: c.description, inApp: c.inApp, email: c.email, locked: c.locked }))}
      quietHours={{ start: settings.quietHours.start, end: settings.quietHours.end, timezone: settings.quietHours.timezone }}
      // "Remind me" reuses My space reminders (P14); only for the person themselves, never while viewing as someone.
      remind={canUseMySpace(actor) ? createReminderAction : undefined}
    />
  );
}
