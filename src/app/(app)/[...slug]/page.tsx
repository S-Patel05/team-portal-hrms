import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { NAV_ITEMS, navAllows } from "@/config/nav";
import { requirePageActor } from "@/platform/authz";

/**
 * Fallback for nav routes whose module has not shipped yet (DIRECTION.md SURFACE-GUIDE §1:
 * the owning module's description is the standfirst). When a module agent creates the real
 * route it takes precedence over this catch-all. Unknown paths 404.
 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const item = NAV_ITEMS.find((i) => i.href === "/" + slug.join("/"));
  return { title: item ? item.title : "Not found" };
}

export default async function ComingSoon({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const path = "/" + slug.join("/");
  const item = NAV_ITEMS.find((i) => i.href === path);
  if (!item) notFound();
  const actor = await requirePageActor();
  if (!navAllows(item, [...actor.permissions.keys()])) forbidden();
  return (
    <>
      <PageHeader title={item.title} standfirst={item.description} />
      <EmptyState
        icon={item.icon}
        hue={item.hue}
        title={`${item.title} is coming soon.`}
        description={`${item.description} It appears here by itself when it is ready. Everything else works as usual.`}
        action={
          <Button variant="outline" asChild>
            <Link href="/dashboard">Go to Home</Link>
          </Button>
        }
      />
    </>
  );
}
