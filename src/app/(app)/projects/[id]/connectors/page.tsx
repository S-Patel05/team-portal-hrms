import Link from "next/link";
import { notFound } from "next/navigation";
import { Plug, Plus, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { assertProjectAccess } from "@/modules/clients/service";
import { listConnectors } from "@/modules/connectors/service";
import { ConnectorActions, NewConnectorDialog } from "@/modules/connectors/components/connector-ui";
import { ProjectLive } from "@/modules/engine/components/project-live";

export const metadata = { title: "Connected systems" };

const AUTH_TEXT = { none: "No authentication", bearer: "Bearer token", header: "API key header", query: "API key parameter" } as const;
const PROBE_TONE = { queued: "neutral", running: "info", succeeded: "success", failed: "danger" } as const;
const PROBE_WORD = { queued: "Waiting to start", running: "Checking", succeeded: "Checked", failed: "Check failed" } as const;

/** Operate (DIRECTION.md §11.9): connected systems as ledger rows with state words; Connect and Probe are outline. No orange. */
export default async function ConnectorsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  let access;
  try {
    ({ access } = await assertProjectAccess(actor, id, "read"));
  } catch (err) {
    if (isAppError(err)) notFound();
    throw err;
  }
  if (!access.manage) {
    return (
      <EmptyState
        icon={ShieldCheck} hue="slate"
        title="Managers connect client systems."
        description="Connections use the client’s passwords or keys, so only managers add or check them. What AI finds appears on the Sources tab for everyone on the project."
        action={
          <Button variant="outline" asChild>
            <Link href={`/projects/${id}/sources`}>Go to sources</Link>
          </Button>
        }
      />
    );
  }
  const items = await listConnectors(actor, id);
  const active = items.filter((c) => c.status === "active").length;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <ProjectLive projectId={id} types={["connectors.changed"]} />
      <div className="min-w-0">
        {items.length === 0 ? (
          <EmptyState
            icon={Plug} hue="blue"
            title="No connected systems yet."
            description="Add the web address of the client’s system and its key, if it needs one. AI only reads (GET requests), so nothing in their system changes. What it finds is saved as a source."
            action={
              <NewConnectorDialog
                projectId={id}
                trigger={
                  <Button variant="outline">
                    <Plus data-icon="inline-start" />
                    Connect a system
                  </Button>
                }
              />
            }
          />
        ) : (
          <Section
            title="Connected systems"
            count={`${items.length} · ${active} active`}
            index={1}
            actions={
              <NewConnectorDialog
                projectId={id}
                trigger={
                  <Button size="sm" variant="outline">
                    <Plus data-icon="inline-start" />
                    Connect a system
                  </Button>
                }
              />
            }
          >
            <ul className="ledger">
              {items.map((c) => {
                const probing = c.latestProbe?.status === "queued" || c.latestProbe?.status === "running";
                const probe = c.latestProbe;
                return (
                  <li key={c.id} className="relative grid gap-3 py-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h3 className="text-body font-medium text-ink">{c.name}</h3>
                        <StatusBadge status={c.status === "active" ? "active" : "inactive"}>{c.status === "active" ? "Active" : "Disabled"}</StatusBadge>
                        {probe && <StatusBadge tone={PROBE_TONE[probe.status as keyof typeof PROBE_TONE] ?? "neutral"}>{PROBE_WORD[probe.status as keyof typeof PROBE_WORD] ?? probe.status}</StatusBadge>}
                      </div>
                      <p className="text-cell break-all text-ink-muted">{c.baseUrl}</p>
                      <p className="flex flex-wrap gap-x-3 gap-y-1 text-cell text-ink-muted">
                        <span>
                          {AUTH_TEXT[c.authType]}
                          {c.authName ? ` (${c.authName})` : ""}
                        </span>
                        <span className="tabular">
                          {c.authType === "none" ? "no key needed" : c.credential ? (c.credential.status === "active" ? `key ending ${c.credential.last4} · version ${c.credential.version}` : "key revoked") : "key missing"}
                        </span>
                        <span className="tabular">
                          {c.allowedMethods.join(", ")} · up to {c.callBudget} requests per check
                        </span>
                      </p>
                      {probe ? (
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-muted">
                          <span>
                            Last checked <DateTimeText value={probe.createdAt} timeZone={actor.timezone} format="relative" /> · <span className="tabular">{probe.endpointsFound}</span> endpoints found · <span className="tabular">{probe.callsMade}</span> requests made
                          </span>
                          {probe.runId && (
                            <Link href={`/projects/${id}/runs/${probe.runId}`} className="text-ink underline underline-offset-[0.2em] decoration-line-strong">
                              Run
                            </Link>
                          )}
                          {probe.sourceId && (
                            <Link href={`/projects/${id}/sources/${probe.sourceId}`} className="text-ink underline underline-offset-[0.2em] decoration-line-strong">
                              Findings
                            </Link>
                          )}
                        </p>
                      ) : (
                        <p className="text-cell text-ink-muted">Not checked yet.</p>
                      )}
                      {probe?.error && (
                        <p className="flex items-start gap-1.5 text-cell text-bad">
                          <span className="glyph mt-[0.45em]" data-shape="slash" aria-hidden />
                          {probe.error}
                        </p>
                      )}
                    </div>
                    <ConnectorActions
                      projectId={id}
                      connectorId={c.id}
                      name={c.name}
                      status={c.status}
                      authType={c.authType}
                      hasActiveCredential={c.credential?.status === "active"}
                      probing={probing}
                    />
                    {probing && <span className="kw-saving" aria-hidden />}
                  </li>
                );
              })}
            </ul>
          </Section>
        )}
      </div>
      <Section title="How AI stays read-only" variant="plain" index={2}>
        <ul className="space-y-2 text-cell text-ink">
          <li className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
            <span aria-hidden className="mt-[0.6em] h-px w-2 bg-line-strong" />
            Keys are locked so only the background worker can open them. The web app can save a key but never read it back.
          </li>
          <li className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
            <span aria-hidden className="mt-[0.6em] h-px w-2 bg-line-strong" />
            Requests go only to the client’s own address, over https. The portal checks the address is public first and never follows a redirect.
          </li>
          <li className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
            <span aria-hidden className="mt-[0.6em] h-px w-2 bg-line-strong" />
            The AI model never sees the key. Findings keep the names and shapes of the data, not the data itself, and every request is in the audit log.
          </li>
        </ul>
      </Section>
    </div>
  );
}
