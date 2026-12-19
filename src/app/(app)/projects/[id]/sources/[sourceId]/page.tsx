import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { PaperSheet, SheetBlock } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { getSource } from "@/modules/engine/sources";
import { RUN_STATUS_LABELS, RUN_STATUS_TONES, SOURCE_STATUS_LABELS } from "@/modules/engine/labels";
import { DownloadSourceButton, RedigestButton } from "@/modules/engine/components/engine-buttons";
import { RemoveSourceButton } from "@/modules/engine/components/source-intake";
import { ProjectLive } from "@/modules/engine/components/project-live";

export const metadata = { title: "Source" };

const KIND_LABELS: Record<string, string> = {
  goal: "Goals",
  requirement: "Needs and requirements",
  actor: "People and roles",
  process: "Processes",
  data: "Data",
  integration: "Systems and integrations",
  constraint: "Constraints",
  risk: "Problems and risks",
  question: "Questions",
  other: "Other",
};
const TONE = { pending: "neutral", processing: "info", ready: "success", failed: "danger" } as const;
const MAX_SHOWN = 60_000;

/**
 * Read (DIRECTION.md §11.9): what I took from one source, as a paper sheet with the file's facts
 * in the kicker. Every fact carries its quote on a 1px provenance rule. The raw text and the
 * file's record sit beside it as operate slabs.
 */
export default async function SourcePage({ params }: { params: Promise<{ id: string; sourceId: string }> }) {
  const actor = await requirePageActor();
  const { id, sourceId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(sourceId)) notFound();
  let data;
  try {
    data = await getSource(actor, sourceId);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const { source, access, addedByName, runs } = data;
  if (source.projectId !== id) notFound();
  const digest = source.digest;
  const flags = [...(source.extraction?.flags ?? [])];
  const suspicious = digest?.suspiciousInstructions ?? [];
  const grouped = new Map<string, NonNullable<typeof digest>["facts"]>();
  for (const f of digest?.facts ?? []) grouped.set(f.kind, [...(grouped.get(f.kind) ?? []), f]);
  const text = source.extractedText ?? "";
  const canRemove = access.manage || (access.contribute && source.addedBy === actor.employeeId);
  const reading = source.status === "pending" || source.status === "processing";
  const runLive = runs.some((r) => r.status === "queued" || r.status === "running");
  const kind = source.kind === "file" ? "Uploaded file" : source.kind === "connector" ? "Connected system findings" : "Pasted text";

  return (
    <div className="space-y-6">
      <ProjectLive projectId={id} types={["sources.changed"]} />
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-cell text-ink-2">
            <Link href={`/projects/${id}/sources`} className="underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink fine:hover:underline">
              Sources
            </Link>{" "}
            <span aria-hidden className="text-line-strong">
              /
            </span>{" "}
            {kind}
          </p>
          <h2 className="kw-head mt-1 break-words text-ink">{source.title}</h2>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-2">
            <StatusBadge tone={TONE[source.status]}>{source.status === "processing" ? "Reading" : SOURCE_STATUS_LABELS[source.status]}</StatusBadge>
            <span>
              {addedByName ? `Added by ${addedByName}` : "Added by the system"} · <DateTimeText value={source.createdAt} timeZone={actor.timezone} format="datetime" />
            </span>
            {digest && (
              <span>
                {digest.facts.length} facts · {digest.openQuestions.length} open questions
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 md:pb-1">
          {source.fileId && <DownloadSourceButton sourceId={source.id} />}
          {access.contribute && !reading && !runLive && <RedigestButton sourceId={source.id} />}
          {canRemove && <RemoveSourceButton projectId={id} sourceId={source.id} title={source.title} redirectTo={`/projects/${id}/sources`} />}
        </div>
      </div>

      {source.statusMessage && (
        <p role="status" className="flex items-center gap-2 text-body font-semibold text-wait-ink">
          <span className="glyph" data-shape="half" style={{ "--glyph-color": "var(--wait-solid)" } as React.CSSProperties} aria-hidden />
          {source.statusMessage}
        </p>
      )}

      {(flags.length > 0 || suspicious.length > 0) && (
        <Section title="Warnings in this file" count={flags.length + suspicious.length} index={1}>
          <p className="max-w-[68ch] text-body text-ink">AI found text aimed at AI tools, or hidden characters. The portal recorded it and ignored it. AI never follows instructions from client files.</p>
          <ul className="mt-3 space-y-2 text-cell text-ink">
            {flags.map((f) => (
              <li key={f} className="flex items-start gap-2">
                <span className="glyph mt-[0.45em]" data-shape="half" style={{ "--glyph-color": "var(--wait-solid)" } as React.CSSProperties} aria-hidden />
                {f}
              </li>
            ))}
            {suspicious.map((s, i) => (
              <li key={i} className="border-l border-line-strong pl-3 text-ink-2">
                “{s}”
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0 space-y-6">
          {digest ? (
            <PaperSheet
              index={2}
              kicker={{
                left: `${digest.documentType} · read by AI${source.digestModel ? ` (${source.digestModel})` : ""}`,
                right: <DateTimeText value={source.createdAt} timeZone={actor.timezone} format="date" />,
              }}
            >
              <SheetBlock title="What AI found">
                <p>{digest.summary}</p>
              </SheetBlock>
              {[...grouped.entries()].map(([k, facts]) => (
                <SheetBlock key={k} title={KIND_LABELS[k] ?? k}>
                  <ul className="space-y-6">
                    {facts.map((f, i) => (
                      <li key={i}>
                        <p>{f.statement}</p>
                        <blockquote className="mt-2 border-l border-sheet-muted pl-3 text-[0.9375rem] leading-[1.5] text-sheet-muted">
                          “{f.quote}” <span className="whitespace-nowrap">· {f.locator}</span>
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                </SheetBlock>
              ))}
              {digest.openQuestions.length > 0 && (
                <SheetBlock title="Open questions">
                  <ul className="space-y-2">
                    {digest.openQuestions.map((q, i) => (
                      <li key={i} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
                        <span aria-hidden className="mt-[0.7em] h-px w-2 bg-sheet-muted" />
                        <span>{q}</span>
                      </li>
                    ))}
                  </ul>
                </SheetBlock>
              )}
              <p className="mt-8 border-t border-sheet-line pt-4 text-cell text-sheet-muted">Facts, not conclusions. Each quote is word for word from the file. Ask AI and the brief see only these facts.</p>
            </PaperSheet>
          ) : (
            <Section title="What AI found" index={2} error={source.status === "failed"}>
              {reading ? (
                <p className="text-body text-ink">AI is reading this file now, on its own with no tools. This page updates by itself.</p>
              ) : source.status === "failed" ? (
                <p className="text-body text-ink">
                  <span className="font-semibold text-bad-ink">AI couldn’t read this file.</span> Use “Read again” once the problem is fixed, for example after an AI key is connected. The file itself is kept.
                </p>
              ) : (
                <p className="text-body text-ink-2">The text is ready, but AI has not summarised it yet. Use “Read again” to do that now.</p>
              )}
            </Section>
          )}

          <Section title="Text AI read" description={text ? `${new Intl.NumberFormat("en-US").format(text.length)} characters${source.extraction?.truncated ? ", shortened" : ""}` : undefined} index={3}>
            {text ? (
              <details className="group">
                <summary className="inline-flex min-h-9 cursor-pointer items-center text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">Show the text</summary>
                <pre className="mt-3 max-h-[28rem] overflow-auto rounded-sm bg-raised p-4 font-sans text-cell leading-[1.5] whitespace-pre-wrap text-ink">
                  {text.slice(0, MAX_SHOWN)}
                  {text.length > MAX_SHOWN && "\n\n… download the original for the rest."}
                </pre>
              </details>
            ) : (
              <p className="text-body text-ink-2">This file has no text to copy (a scan or an image). With an AI key connected, AI looks at the pages directly.</p>
            )}
          </Section>
        </div>
        <div className="min-w-0 space-y-6">
          <Section title="File" index={4}>
            <KeyValueGrid
              columns={1}
              items={[
                { label: "Kind", value: kind },
                { label: "Type", value: source.contentType },
                { label: "How the text was read", value: source.extraction?.method ?? null },
                { label: "Pages / sheets", value: source.extraction?.pages ?? source.extraction?.sheets?.join(", ") ?? null },
                { label: "Note", value: source.note },
                { label: "Fingerprint (SHA-256)", value: source.sha256 ? <span className="tabular text-cell break-all">{source.sha256}</span> : null },
              ]}
            />
            {source.extraction?.warnings?.length ? (
              <ul className="mt-3 space-y-1 text-cell text-ink-2">
                {source.extraction.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
          </Section>
          <Section title="Reading history" count={runs.length || undefined} index={5}>
            {runs.length === 0 ? (
              <p className="text-body text-ink-2">Added directly, so there is no reading history.</p>
            ) : (
              <Ledger>
                {runs.map((r) => (
                  <LedgerRow key={r.id} href={`/projects/${id}/runs/${r.id}`} label={<DateTimeText value={r.createdAt} timeZone={actor.timezone} format="datetime" />} state={<StatusBadge tone={RUN_STATUS_TONES[r.status]}>{RUN_STATUS_LABELS[r.status]}</StatusBadge>} />
                ))}
              </Ledger>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
