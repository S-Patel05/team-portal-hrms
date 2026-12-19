import type { CSSProperties } from "react";
import Link from "next/link";
import { Section } from "@/components/shell/section";
import { Banner } from "@/components/shell/banner";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { projectOr404 } from "@/modules/clients/page-guard";
import { exportableDocuments, exportStats, listProjectExports, requestableAudiences } from "@/modules/exports/service";
import { listShareLinks } from "@/modules/share/service";
import { demoPlan, listDemos, readyDemosForDocument } from "@/modules/demos/service";
import { activeKitInfo } from "@/modules/brandkit/service";
import { ExportDialog, ExportsTable } from "@/modules/exports/components/exports-panel";
import { ShareDialog, ShareLinkList, type ShareableDocument } from "@/modules/share/components/share-panel";
import { DemoCards, GenerateDemosDialog } from "@/modules/demos/components/demos-panel";
import { whenText } from "@/modules/exports/components/output-row";

export const metadata = { title: "Exports, share links and demos" };
export const dynamic = "force-dynamic";

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Exports tab (SURFACE-GUIDE §14): the project header sits above (layout). The tab opens with its
 * title, ONE sentence that says what is ready and live, and one filled button (Export document).
 * Three cards follow: files, client links and demos, each in the shared row anatomy (cards on phones).
 */
export default async function ProjectExportsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission("exports.create");
  const data = await projectOr404(id, async () => {
    const [documents, artifacts, stats, kit] = await Promise.all([exportableDocuments(actor, id), listProjectExports(actor, id), exportStats(actor, id), activeKitInfo()]);
    const canShare = can(actor, "share.manage");
    const links = canShare ? await listShareLinks(actor, id) : [];
    const [demos, plans] = await Promise.all([listDemos(actor, id), demoPlan(actor, id)]);
    const shareable: ShareableDocument[] = [];
    for (const d of documents) {
      const versions = d.versions.filter((v) => v.baselined).map((v) => ({ id: v.id, label: v.label, current: v.current }));
      if (!versions.length) continue;
      const ready = await readyDemosForDocument(actor, d.id);
      shareable.push({ id: d.id, title: d.title, kind: d.kind, pricingIncluded: d.setup ? d.setup.includePricing : undefined, docKind: d.setup?.docKind, versions, demos: ready.map((r) => ({ id: r.id, versionId: r.versionId, label: `${r.tierName} · demo v${r.demoVersion}` })) });
    }
    return { documents, artifacts, stats, kit, canShare, links, demos, plans, shareable };
  });
  const readOnly = actor.readOnly;
  const noKit = !data.kit;
  const currentDemos = data.demos.filter((d) => d.status === "ready" && !d.stale).length;
  const lastGenerated = data.artifacts.filter((a) => a.status === "ready" && a.finishedAt).map((a) => a.finishedAt as string).sort().at(-1) ?? null;

  return (
    <div>
      <div className="kw-settle flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" style={{ "--i": 0 } as CSSProperties}>
        <div className="min-w-0 max-w-[68ch]">
          <h2 className="text-[1.375rem] leading-[1.25] font-semibold tracking-[-0.01em] text-balance text-ink md:text-[1.5rem]">Exports, client links and demos</h2>
          <p className="mt-1.5 text-body text-pretty text-ink-2">
            <span className="tabular font-medium text-ink">{n(data.stats.artifacts, "file")}</span> ready to download
            {data.stats.pending > 0 && <>, {data.stats.pending} being made now</>}
            {" · "}
            <span className="tabular font-medium text-ink">{n(data.stats.activeLinks, "client link")}</span> open
            {" · "}
            <span className="tabular font-medium text-ink">{n(currentDemos, "demo")}</span> up to date.
            {lastGenerated && <> Last file made {whenText(lastGenerated, actor.timezone)}.</>}
            {data.kit ? ` Every copy carries brand kit version ${data.kit.version}.` : ""}
          </p>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 md:pb-1">
            <GenerateDemosDialog projectId={id} plans={data.plans} />
            {data.canShare && <ShareDialog projectId={id} documents={data.shareable} canSharePricing={can(actor, "pricing.view") && can(actor, "pricing.share_external")} disabled={noKit} />}
            <ExportDialog documents={data.documents} audiences={requestableAudiences(actor)} disabled={noKit} />
          </div>
        )}
      </div>

      {noKit && (
        <Banner
          tone="wait"
          className="mt-6"
          title="Exports and client links need the brand and legal kit."
          action={
            can(actor, "brandkit.manage") ? (
              <Button variant="outline" asChild>
                <Link href="/admin/brand-kit">Set up the brand kit</Link>
              </Button>
            ) : undefined
          }
        >
          {can(actor, "brandkit.manage") ? "It holds your logo, company details and signature. It takes about 5 minutes." : "Ask an admin to set it up. It holds the logo, company details and signature."}
        </Banner>
      )}

      <div className="mt-8 flex flex-col gap-5">
        <Section index={2} title="Files" count={data.artifacts.length || undefined} description="PDF and Word copies of agreed versions. Every download is the same file.">
          <ExportsTable artifacts={data.artifacts} timeZone={actor.timezone} readOnly={readOnly} />
        </Section>

        {data.canShare && (
          <Section index={3} title="Client links" count={data.links.length || undefined} description="Each link opens one agreed version, with no account. You can revoke it at any time.">
            <ShareLinkList projectId={id} links={data.links} timeZone={actor.timezone} readOnly={readOnly} />
          </Section>
        )}

        <Section index={4} title="Interactive demos" count={data.demos.length || undefined} description="A clickable demo for each option, with made-up data.">
          <DemoCards projectId={id} demos={data.demos} timeZone={actor.timezone} readOnly={readOnly} />
        </Section>
      </div>
    </div>
  );
}
