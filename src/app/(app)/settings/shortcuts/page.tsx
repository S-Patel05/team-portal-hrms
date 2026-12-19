import { PageHeader } from "@/components/shell/page-header";
import { can, requirePageActor } from "@/platform/authz";
import { ShortcutSettings } from "@/modules/notifications-ui/components/shortcut-settings";
import { PersonalSettingsNav } from "@/modules/settings/components/personal-settings-nav";

export const metadata = { title: "Keyboard shortcuts" };

/** Settings → Keyboard shortcuts (KEY-02, KEY-03). Every signed-in person, their own shortcuts only. */
export default async function ShortcutSettingsPage() {
  const actor = await requirePageActor();
  return (
    <>
      <PageHeader title="Keyboard shortcuts" standfirst="See every shortcut, change the keys, or turn single-key shortcuts off. Your changes are yours alone. Press ? on any page to see its keys." />
      <PersonalSettingsNav current="shortcuts" />
      <div className="kw-settle max-w-4xl" style={{ "--i": 1 } as React.CSSProperties}>
        <ShortcutSettings showDefaultsLink={can(actor, "settings.manage") || can(actor, "roles.manage")} />
      </div>
    </>
  );
}
