import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, MonitorPlay, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/shell/status-badge";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { Section } from "@/components/shell/section";
import { ErrorState } from "@/components/shell/error-state";
import { AreaTile } from "@/components/shell/area-tile";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { requirePagePermission } from "@/platform/authz";
import { isUuid } from "@/platform/ids";
import { projectOr404 } from "@/modules/clients/page-guard";
import { demoViewerUrl, getDemo } from "@/modules/demos/service";
import { DemoFrame } from "@/modules/demos/components/demo-frame";
import { DemoPhoneNode } from "@/modules/demos/components/demo-node";
import { whenText } from "@/modules/exports/components/output-row";

export const metadata = { title: "Interactive demo" };
export const dynamic = "force-dynamic";

const LIVE: Record<string, string> = {
  queued: "Waiting to start",
  generating: "Being made",
  validating: "Being checked",
};

/**
 * Demo detail (SURFACE-GUIDE §14): the demo in a sandboxed frame with a header bar that names the
 * option and version (and says "Out of date" when the agreed version moved). One filled button:
 * Download. While it is being made, a route line shows the three steps; nothing waits blank.
 */
export default async function DemoViewerPage({ params }: { params: Promise<{ id: string; demoId: string }> }) {
  const { id, demoId } = await params;
  if (!isUuid(demoId)) notFound();
  const actor = await requirePagePermission("exports.create");
  const demo = await projectOr404(id, () => getDemo(actor, demoId));
  if (demo.projectId !== id) notFound();
  const frame = demo.status === "ready" ? await demoViewerUrl(actor, demoId) : null;
  const v = demo.validation;
  const back = `/projects/${id}/exports`;
  const settle = (i: number) => ({ "--i": i }) as CSSProperties;
  const steps: RouteStation[] = [
    { key: "wait", name: "Waiting", state: demo.status === "queued" ? "now" : "done" },
    { key: "made", name: "Made", state: demo.status === "generating" ? "now" : demo.status === "queued" ? "todo" : "done" },
    { key: "checked", name: "Checked", state: demo.status === "validating" ? "now" : demo.status === "ready" ? "done" : "todo" },
  ];

  return (
    <div>
      <div className="kw-settle flex flex-col gap-4 md:flex-row md:items-end md:justify-between" style={settle(0)}>
        <div className="min-w-0 max-w-[68ch]">
          <Link href={back} className="mb-3 inline-flex min-h-10 items-center gap-1.5 rounded-[10px] text-ui text-ink-2 fine:hover:text-ink fine:hover:underline coarse:min-h-11">
            <ArrowLeft className="size-4" aria-hidden /> Exports, client links and demos
          </Link>
          <div className="flex items-center gap-3">
            <AreaTile icon={MonitorPlay} hue="gold" />
            <h2 className="text-[1.375rem] leading-[1.25] font-semibold tracking-[-0.01em] text-balance text-ink md:text-[1.5rem]">{demo.tierName} demo</h2>
          </div>
          <p className="mt-2 text-body text-pretty text-ink-2">
            <span className="tabular font-medium text-ink">
              {demo.versionLabel} · demo {demo.demoVersion}
            </span>
            {demo.status === "ready" && v ? (
              <>
                {" "}
                · checked{demo.finishedAt ? ` ${whenText(demo.finishedAt, actor.timezone)}` : ""}: {v.screens} screens open,{" "}
                {v.network.length === 0 ? "nothing is sent online" : `${v.network.length} network requests`}, {v.console.length === 0 ? "no errors" : `${v.console.length} errors`}.
              </>
            ) : demo.status === "failed" ? (
              <> · the last try failed. Make it again from the exports tab.</>
            ) : (
              <> · {LIVE[demo.status]?.toLowerCase()}. It appears here once it passes its checks.</>
            )}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusBadge tone={demo.status === "ready" ? "ok" : demo.status === "failed" ? "bad" : "info"}>{demo.status === "ready" ? "Ready" : (LIVE[demo.status] ?? "Failed")}</StatusBadge>
            {demo.stale && <StatusBadge tone="wait">Out of date</StatusBadge>}
          </div>
        </div>
        {demo.status === "ready" && (
          <div className="hidden shrink-0 md:block md:pb-1">
            <DemoPhoneNode href={`/api/demos/${demo.id}/download`} />
            <Button variant="primary" asChild>
              <a href={`/api/demos/${demo.id}/download`} download>
                <Download data-icon="inline-start" aria-hidden /> Download demo
              </a>
            </Button>
          </div>
        )}
      </div>

      <div className="kw-settle mt-8" style={settle(1)}>
        {frame ? (
          <DemoFrame
            src={frame.url}
            title={`${demo.tierName} interactive demo`}
            label={`${demo.tierName} · ${demo.versionLabel}`}
            notice={demo.stale ? "Out of date: the agreed version changed after this demo was made." : undefined}
          />
        ) : demo.status === "failed" ? (
          <ErrorState
            title="Couldn’t make this demo"
            description={
              <>
                {demo.error ?? "It did not pass its checks."} The specification and its files are not affected.
              </>
            }
            alternative={
              <Button variant="outline" asChild>
                <Link href={back}>Make it again from the exports tab</Link>
              </Button>
            }
          />
        ) : (
          <div className="relative overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1" aria-busy="true" aria-live="polite">
            <div className="flex flex-col gap-5 px-5 py-6 md:px-7">
              <div className="max-w-[52ch]">
                <h3 className="text-section text-ink">{LIVE[demo.status] ?? "Working"}</h3>
                <p className="mt-1.5 text-body text-ink-2">We open every screen for every option and role in a safe browser. The demo appears here when nothing on it reaches the internet and nothing shows an error. It usually takes a few minutes.</p>
              </div>
              <RouteLine stations={steps} label="Demo progress" />
            </div>
            <div className="border-t border-line p-4" aria-hidden>
              <Skeleton className="h-[min(50dvh,420px)] w-full rounded-[var(--r-tile)]" />
            </div>
          </div>
        )}
      </div>

      {v && (
        <Section index={2} className="mt-6" title="What we checked" description="The demo was opened in a locked-down browser on its own web address. A network request, an error or an empty screen would have stopped it.">
          <KeyValueGrid
            columns={2}
            items={[
              { label: "Screens opened", value: <span className="tabular">{v.screens} (every option, role and module)</span> },
              { label: "Sent online", value: v.network.length === 0 ? "Nothing" : <span className="tabular">{v.network.length} requests</span> },
              { label: "Errors", value: v.console.length === 0 ? "None" : <span className="tabular">{v.console.length}</span> },
              { label: "Accessibility check", value: v.axeRan ? (v.axe.length ? `${v.axe.length} serious issues` : "No serious issues") : "Not run" },
              { label: "File size", value: <span className="tabular">{Math.round(v.bytes / 1024)} KB</span> },
              { label: "File fingerprint", value: <span className="tabular">{v.sha256.slice(0, 16)}…</span> },
              { label: "Modules included", value: demo.moduleNames.join(", "), wide: true },
              { label: "Shown locked", value: demo.lockedModuleNames.join(", ") || "None", wide: true },
              { label: "Made with", value: `${demo.provider ?? "—"} · ${demo.model ?? "—"} · ${demo.attempts} ${demo.attempts === 1 ? "try" : "tries"}` },
              { label: "Made on", value: demo.finishedAt ? <span className="tabular">{whenText(demo.finishedAt, actor.timezone)}</span> : "—" },
            ]}
          />
          {v.warnings.length > 0 && (
            <ul className="mt-4 space-y-2">
              {v.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2 rounded-[var(--r-tile)] bg-wait-bg px-3 py-2 text-body text-ink">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-wait-ink" aria-hidden />
                  <span className="min-w-0">{w}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}
