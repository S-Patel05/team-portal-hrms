import Link from "next/link";
import { SHEET_INK } from "@/modules/specs/components/sheet-ink";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { UserAvatar } from "@/components/shell/user-avatar";
import { versionWord } from "@/modules/specs/components/words";
import { DateTimeText } from "@/components/shell/date-time-text";
import { PaperSheet, SheetBlock } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { requirePagePermission } from "@/platform/authz";
import { isUuid } from "@/platform/ids";
import { activeChangeRequestKey, getChangeRequest, listDrift } from "@/modules/specs/service";
import { loadDocContext, orNotFound } from "@/modules/specs/server/page-data";
import { CrStatusBadge } from "@/modules/specs/components/badges";
import { CrActions } from "@/modules/specs/components/cr-actions";
import { DiffView } from "@/modules/specs/components/diff-view";
import { GateList } from "@/modules/specs/components/dialogs";
import { DriftTimeline } from "@/modules/specs/components/drift-timeline";

export const metadata = { title: "Change request" };

const SCOPE_SENTENCE = { none: "Scope stays the same.", minor: "A small change to scope.", moderate: "A medium change to scope.", major: "A large change to scope." } as const;
const SCOPE_WORD = { none: "No change", minor: "Small", moderate: "Medium", major: "Large" } as const;

export default async function ChangeRequestPage({ params }: { params: Promise<{ id: string; docId: string; crId: string }> }) {
  const { id, docId, crId } = await params;
  if (!isUuid(crId)) notFound();
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const [detail, drift, otherActiveKey] = await Promise.all([orNotFound(getChangeRequest(actor, docId, crId)), listDrift(actor, docId), activeChangeRequestKey(actor, docId)]);
  const { cr, diff, diffLabels, caps, boundToDraft, submitterId } = detail;
  const base = `/projects/${id}/specs/${docId}`;
  const history = drift.filter((e) => e.changeRequestId === cr.id);
  const showGates = boundToDraft && (cr.status === "in_progress" || cr.status === "rejected");
  const days = cr.timelineImpactDays;
  const impact = `${SCOPE_SENTENCE[cr.scopeImpact]} ${days === 0 ? "No change to the timeline." : `${days > 0 ? "Adds" : "Saves"} ${Math.abs(days)} working day${Math.abs(days) === 1 ? "" : "s"}.`}`;
  // The request's journey as one route line (DIRECTION-V3 §9 stepper): raised, draft edited, approval, agreed.
  const order = ["proposed", "in_progress", "submitted", "approved"] as const;
  const reached = cr.status === "rejected" ? 2 : cr.status === "withdrawn" ? -1 : order.indexOf(cr.status as (typeof order)[number]);
  const stations: RouteStation[] = [
    {
      key: "raised",
      name: "Raised",
      when: (
        <>
          {cr.raisedByName} · <DateTimeText value={cr.createdAt} timeZone={actor.timezone} format="date" />
        </>
      ),
      state: "done",
    },
    {
      key: "edit",
      name: "Draft edited",
      when: cr.status === "in_progress" ? "Being edited now" : reached > 1 ? "Edits finished" : "Starts when work begins",
      state: cr.status === "in_progress" ? "now" : reached > 1 ? "done" : "todo",
    },
    {
      key: "approval",
      name: cr.status === "rejected" ? "Sent back" : "Approval",
      when: cr.status === "submitted" ? "Waiting for a manager" : reached > 1 && cr.status !== "in_progress" ? `By ${cr.decidedByName ?? "a manager"}` : "Not sent yet",
      state: cr.status === "submitted" ? "wait" : cr.status === "rejected" ? "blocked" : reached > 2 ? "done" : "todo",
    },
    {
      key: "agreed",
      name: "Part of the agreed version",
      when: cr.status === "approved" && cr.targetVersionLabel ? versionWord(cr.targetVersionLabel, true) : "After approval",
      state: cr.status === "approved" ? "done" : "todo",
    },
  ];

  return (
    <div className="space-y-6">
      <Link href={`${base}/changes`} className="inline-flex min-h-8 items-center gap-1 rounded-[8px] text-ui font-semibold text-ink-2 fine:hover:text-ink fine:hover:underline coarse:min-h-11">
        <ChevronLeft className="size-4" aria-hidden /> All change requests
      </Link>

      {/* the change request's own head: key, title, one sentence, state mark; actions to the right */}
      <div className="kw-settle flex flex-col gap-4 md:flex-row md:items-start md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="min-w-0 max-w-[72ch]">
          <p className="tabular text-meta font-semibold text-ink-2">Change request {cr.key}</p>
          <h2 className="kw-head mt-1 text-balance text-ink">{cr.title}</h2>
          <p className="mt-2 flex items-start gap-2.5 text-body text-pretty text-ink">
            <UserAvatar name={cr.requestedByName} size="xs" className="mt-0.5" />
            <span>
              {cr.requestedBySource === "client" ? "Client request. " : "Team request. "}
              {cr.requestedByName} asked for this change to the agreed version. {impact}
            </span>
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-meta text-ink-2">
            <CrStatusBadge status={cr.status} />
            {cr.status === "approved" && cr.targetVersionLabel && <span>{versionWord(cr.targetVersionLabel, true)} is now the agreed version.</span>}
          </div>
        </div>
        <CrActions
          cr={cr}
          caps={caps}
          projectId={id}
          boundToDraft={boundToDraft}
          otherActiveKey={otherActiveKey && otherActiveKey !== cr.key ? otherActiveKey : null}
          actor={{ name: actor.name }}
          isSubmitter={submitterId === actor.employeeId}
        />
      </div>

      {cr.status !== "withdrawn" && (
        <div className="kw-card px-4 py-4 md:px-6">
          <RouteLine stations={stations} label="Where this change request is" />
        </div>
      )}

      {cr.status === "rejected" && cr.decisionNote && (
        <p role="status" className="flex max-w-[72ch] items-start gap-2 text-body text-ink">
          <StatusBadge tone="danger" className="mt-1 shrink-0">
            Sent back by {cr.decidedByName}
          </StatusBadge>
          <span className="text-ink-2">{cr.decisionNote}</span>
        </p>
      )}
      {cr.status === "approved" && (
        <p role="status" className="flex max-w-[72ch] flex-wrap items-start gap-x-2 gap-y-1 text-body">
          <StatusBadge tone="success" className="mt-1 shrink-0">
            Approved by {cr.decidedByName}
            {cr.decidedAt && (
              <>
                {" "}
                on <DateTimeText value={cr.decidedAt} timeZone={actor.timezone} format="date" />
              </>
            )}
          </StatusBadge>
          {cr.decisionNote && <span className="text-ink-2">“{cr.decisionNote}”</span>}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* the proposed change, on paper */}
        <PaperSheet className={SHEET_INK} index={2} kicker={{ left: `${cr.key} · ${cr.requestedBySource === "client" ? "Asked by the client" : "Asked by our team"}`, right: "Change to the agreed version" }}>
          <SheetBlock title="What changes">
            <p className="whitespace-pre-wrap">{cr.whatChanged}</p>
          </SheetBlock>
          <SheetBlock title="Why">
            <p className="whitespace-pre-wrap">{cr.why}</p>
          </SheetBlock>
        </PaperSheet>

        {/* the decision rail */}
        <aside className="space-y-6" aria-label="Request and impact">
          <Section title="Who asked, and the impact" index={3} contentClassName="pt-0">
            <KeyValueGrid
              items={[
                { label: "Asked by", value: `${cr.requestedByName}${cr.requestedBySource === "client" ? ", for the client" : ", our team"}` },
                { label: "Scope", value: `${SCOPE_WORD[cr.scopeImpact]}${cr.scopeImpactNote ? ` · ${cr.scopeImpactNote}` : ""}` },
                {
                  label: "Timeline",
                  value: (
                    <span className="tabular">
                      {days === 0 ? "No change" : `${days > 0 ? "+" : "−"}${Math.abs(days)} working day${Math.abs(days) === 1 ? "" : "s"}`}
                      {cr.timelineImpactNote ? ` · ${cr.timelineImpactNote}` : ""}
                    </span>
                  ),
                },
                ...(cr.priceImpactRef !== undefined
                  ? [{ label: "Price", value: cr.priceImpactRef ? `Recorded in pricing (${cr.priceImpactRef}). Only people with pricing access see it.` : "No price change recorded" }]
                  : []),
                { label: "Sent for approval as", value: cr.targetVersionLabel ? versionWord(cr.targetVersionLabel, true) : "Not sent yet" },
              ]}
            />
          </Section>
          {showGates && (
            <Section title="Readiness checks" description="Every check must pass before you can send this for approval." index={4} contentClassName="pt-0">
              <GateList check={{ gates: spec.gates }} />
            </Section>
          )}
          {history.length > 0 && (
            <Section title="History" count={history.length} index={5} contentClassName="pt-0">
              <DriftTimeline events={history} timeZone={actor.timezone} base={base} compact />
            </Section>
          )}
        </aside>
      </div>

      <section aria-labelledby="cr-diff-title" className="space-y-4">
        <h2 id="cr-diff-title" className="kw-sub text-ink">
          What changed in the document
        </h2>
        {diff && diffLabels ? (
          <DiffView diff={diff} labels={diffLabels} index={6} />
        ) : (
          <p className="max-w-[72ch] text-body text-ink-2">
            {cr.status === "proposed" ? "Start work to open the draft for editing. What you change appears here as you edit." : "No document changes are linked to this change request."}
          </p>
        )}
      </section>
    </div>
  );
}
