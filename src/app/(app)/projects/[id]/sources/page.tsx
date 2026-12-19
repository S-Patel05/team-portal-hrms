import Link from "next/link";
import { FileImage, FilePlus2, FileSpreadsheet, FileText, LockKeyhole, MessageSquareQuote, NotebookPen, Plug, ShieldCheck, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { assertProjectAccess } from "@/modules/clients/service";
import { listSources, type SourceListItem } from "@/modules/engine/sources";
import { SOURCE_STATUS_LABELS } from "@/modules/engine/labels";
import { SourceIntake } from "@/modules/engine/components/source-intake";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { EngineMobileNode } from "@/modules/engine/components/engine-mobile-node";
import { projectOr404 } from "@/modules/clients/page-guard";

export const metadata = { title: "Project sources" };

function kindOf(s: SourceListItem): { word: string; icon: LucideIcon } {
  if (s.kind === "connector") return { word: "Connected system", icon: Plug };
  if (s.kind === "text") return { word: "Pasted notes", icon: NotebookPen };
  if (s.contentType.startsWith("image/")) return { word: "Image", icon: FileImage };
  if (s.contentType.includes("spreadsheet") || s.contentType === "text/csv") return { word: "Spreadsheet", icon: FileSpreadsheet };
  if (s.contentType === "text/vtt" || s.contentType === "application/x-subrip") return { word: "Transcript", icon: MessageSquareQuote };
  if (s.contentType === "application/pdf") return { word: "PDF", icon: FileText };
  if (s.contentType.includes("word")) return { word: "Word document", icon: FileText };
  return { word: "Document", icon: FileText };
}

function sizeText(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TONE = { pending: "neutral", processing: "info", ready: "success", failed: "danger" } as const;

const SAFETY: { icon: LucideIcon; text: React.ReactNode }[] = [
  { icon: LockKeyhole, text: "Files are stored privately. Download links expire quickly, and every download is logged." },
  { icon: ShieldCheck, text: "AI reads each file on its own, with no tools. If a file hides instructions, AI flags them and never follows them." },
  { icon: Sparkles, text: "Ask AI and the intake brief only use facts from this project’s sources." },
];

/**
 * Sources (SURFACE-GUIDE §13): the project's client files as sentence rows (a type tile, the title,
 * then what AI found in words), the state as a badge in a fixed column, and who added it when. Adding a
 * file sits beside the list; how files are kept safe is said once, in plain words, under it.
 */
export default async function SourcesPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { access } = await projectOr404(id, () => assertProjectAccess(actor, id, "read"));
  const sources = await listSources(actor, id);
  const ready = sources.filter((s) => s.status === "ready").length;
  const reading = sources.filter((s) => s.status === "processing" || s.status === "pending").length;
  const facts = sources.reduce((n, s) => n + s.factCount, 0);
  const flagged = sources.filter((s) => s.flagCount > 0).length;
  const canAdd = access.contribute && !actor.readOnly;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <ProjectLive projectId={id} types={["sources.changed"]} />
      {canAdd && <EngineMobileNode label="Add a source" href="#add-source" icon="add" />}
      <div className="min-w-0">
        {sources.length === 0 ? (
          <EmptyState
            icon={FilePlus2} hue="blue"
            title="No sources yet."
            description={
              canAdd
                ? "Everything AI knows about this project comes from here. Add the client’s documents, spreadsheets, screenshots or call transcripts, or paste your notes. AI turns each one into facts you can trace back."
                : "Project members add the client’s files here. Each one shows what AI found in it once it is read."
            }
          />
        ) : (
          <Section
            title="Sources"
            description={
              <>
                {plural(ready, "source")} read{reading ? `, ${reading} still reading` : ""}. AI found {plural(facts, "fact")} so far.
                {flagged > 0 ? ` ${plural(flagged, "source")} ${flagged === 1 ? "has" : "have"} a warning to check.` : ""}
              </>
            }
            index={1}
          >
            <Ledger>
              {sources.map((s) => {
                const kind = kindOf(s);
                const Icon = kind.icon;
                const badge = <StatusBadge tone={TONE[s.status]}>{s.status === "processing" ? "Reading" : SOURCE_STATUS_LABELS[s.status]}</StatusBadge>;
                return (
                  <LedgerRow
                    key={s.id}
                    href={`/projects/${id}/sources/${s.id}`}
                    lines={2}
                    className="relative"
                    label={
                      <span className="flex min-w-0 items-center gap-3">
                        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-raised text-ink-2 [&>svg]:size-[1.125rem]">
                          <Icon />
                        </span>
                        <span className="min-w-0 max-sm:whitespace-normal sm:truncate">{s.title}</span>
                      </span>
                    }
                    meta={
                      <span className="block space-y-0.5 pl-12 whitespace-normal">
                        <span className="mb-1 block sm:hidden">{badge}</span>
                        <span className="block">
                          {kind.word}
                          {s.status === "ready" && (
                            <>
                              {" · "}
                              <span className="tabular">{plural(s.factCount, "fact")}</span>
                              {s.questionCount > 0 && <>, {plural(s.questionCount, "open question")}</>}
                            </>
                          )}
                          {s.flagCount > 0 && (
                            <>
                              {" · "}
                              <span className="inline-flex items-center gap-1 font-semibold whitespace-nowrap text-wait-ink">
                                <TriangleAlert className="size-3.5" aria-hidden />
                                {plural(s.flagCount, "warning")}
                              </span>
                            </>
                          )}
                        </span>
                        <span className="block">
                          {s.addedByName ? `Added by ${s.addedByName}` : "Added by the system"}, <DateTimeText value={s.createdAt} timeZone={actor.timezone} format="date" />
                          {s.sizeBytes > 0 && <> · {sizeText(s.sizeBytes)}</>}
                        </span>
                        {s.statusMessage && <span className="block font-semibold text-wait-ink">{s.statusMessage}</span>}
                      </span>
                    }
                    state={<span className="max-sm:hidden">{badge}</span>}
                  >
                    {(s.status === "processing" || s.status === "pending") && <span className="kw-saving" aria-hidden />}
                  </LedgerRow>
                );
              })}
            </Ledger>
          </Section>
        )}
      </div>
      <div className="min-w-0 space-y-6">
        {canAdd && (
          <Section id="add-source" title="Add a source" description="PDF, Word, Excel, images, transcripts or pasted notes." index={2}>
            <SourceIntake projectId={id} />
          </Section>
        )}
        <Section title="How client files are kept safe" variant="plain" index={3}>
          <ul className="space-y-3">
            {SAFETY.map((item, i) => {
              const Icon = item.icon;
              return (
                <li key={i} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 text-body text-ink">
                  <Icon aria-hidden className="mt-0.5 size-[1.125rem] text-ink-2" />
                  <span>{item.text}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-body text-ink-2">
            Have a question about these files?{" "}
            <Link href={`/projects/${id}/chat`} className="font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline">
              Ask AI
            </Link>
          </p>
        </Section>
      </div>
    </div>
  );
}
