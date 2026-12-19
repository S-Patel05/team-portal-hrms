import { Puzzle } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePageActor } from "@/platform/authz";
import { listMyDevices } from "@/modules/devices/service";
import { PersonalSettingsNav } from "@/modules/settings/components/personal-settings-nav";
import { toDeviceItems } from "@/modules/devices/components/device-items";
import { DeviceList } from "@/modules/devices/components/device-list";

export const metadata = { title: "Connected devices" };
export const dynamic = "force-dynamic";

/** Settings → Connected devices (EXT-02): every browser where the Chrome extension uses your account. */
export default async function ConnectedDevicesPage() {
  const actor = await requirePageActor();
  const items = toDeviceItems(await listMyDevices(actor), actor);
  const live = items.filter((d) => d.state !== "revoked").length;
  return (
    <>
      <PageHeader
        title="Connected devices"
        standfirst="Browsers where the Chrome extension uses your account. Disconnect any you don’t use or don’t recognise."
      />
      <PersonalSettingsNav current="devices" />
      <Section
        title="The Chrome extension"
        count={live ? `${live} connected` : undefined}
        description="A connected browser can never see salaries, prices, or anyone’s legal name."
        index={1}
      >
        {items.length > 0 ? (
          <DeviceList items={items} timeZone={actor.timezone} mode="self" employeeId={actor.employeeId} />
        ) : (
          <EmptyState
            icon={Puzzle}
            title="No browsers connected yet"
            description="Install the Chrome extension, open it from the browser toolbar and press Connect. It appears here, and you can disconnect it at any time."
            compact
          />
        )}
      </Section>
    </>
  );
}
