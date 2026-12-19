import Link from "next/link";
import { Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePagePermission } from "@/platform/authz";
import { listAllDevices } from "@/modules/devices/service";
import { toDeviceItems } from "@/modules/devices/components/device-items";
import { DeviceList } from "@/modules/devices/components/device-list";

export const metadata = { title: "Connected devices" };
export const dynamic = "force-dynamic";

/**
 * Admin → Connected devices (EXT-02): every browser connected with the Chrome extension across the
 * company, for the People team. A person's own list is on their record (Sign-in tab).
 */
export default async function AdminDevicesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const actor = await requirePagePermission("people.manage");
  const { show } = await searchParams;
  const includeRevoked = show === "all";
  const items = toDeviceItems(await listAllDevices(actor, { includeRevoked }), actor);
  const live = items.filter((d) => d.state !== "revoked");
  const people = new Set(live.map((d) => d.owner?.employeeId)).size;
  return (
    <>
      <PageHeader
        title="Connected devices"
        folio="Admin"
        standfirst={
          live.length
            ? `${live.length} ${live.length === 1 ? "browser is" : "browsers are"} connected with the Chrome extension, for ${people} ${people === 1 ? "person" : "people"}. Disconnect any that shouldn’t have access.`
            : "No browser is connected with the Chrome extension right now."
        }
        tools={
          <Button variant="outline" asChild>
            <Link href={includeRevoked ? "/admin/devices" : "/admin/devices?show=all"}>{includeRevoked ? "Hide disconnected" : "Show disconnected (30 days)"}</Link>
          </Button>
        }
      />
      <Section title="The Chrome extension" description="Deactivating a person disconnects all of their browsers at once." index={1}>
        {items.length > 0 ? (
          <DeviceList items={items} timeZone={actor.timezone} mode="admin" showOwner />
        ) : (
          <EmptyState
            icon={Puzzle}
            title="No connected browsers"
            description="When someone connects the Chrome extension, the browser appears here with when it was last used."
            compact
          />
        )}
      </Section>
    </>
  );
}
