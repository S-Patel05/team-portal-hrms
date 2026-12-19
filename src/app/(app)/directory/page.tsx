import { Suspense } from "react";
import { requirePagePermission } from "@/platform/authz";
import { listDirectory } from "@/modules/org/service";
import { DirectoryView } from "@/modules/org/components/directory-view";

export const metadata = { title: "Directory" };

export default async function DirectoryPage() {
  const actor = await requirePagePermission("people.read");
  const { entries, presenceWired } = await listDirectory(actor);
  return (
    <Suspense>
      <DirectoryView entries={entries} presenceWired={presenceWired} initialIso={new Date().toISOString()} viewerId={actor.employeeId} />
    </Suspense>
  );
}
