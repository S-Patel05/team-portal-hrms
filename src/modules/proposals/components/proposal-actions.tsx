"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Archive, Check, FileOutput, MoreHorizontal, RefreshCcw, RotateCcw, Send } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { archiveProposalAction, markReadyAction, markSentAction, prepareClientDocumentAction, recordDecisionAction, reopenDraftAction, repinBaselineAction } from "../actions";
import type { ProposalStatusValue } from "../model";
import { useAction } from "./use-action";

export function ProposalActions({
  proposalId,
  status,
  stale,
  newerBaselineLabel,
  blockingReasons,
  tiers,
  hasClientDocument = false,
  setupText,
  docKind = "proposal",
}: {
  proposalId: string;
  status: ProposalStatusValue;
  stale: boolean;
  newerBaselineLabel: string | null;
  blockingReasons: string[];
  tiers: { id: string; name: string }[];
  hasClientDocument?: boolean;
  /** "Brief · 3 versions · Priced": confirmed before Mark ready, because issuing fixes the setup. */
  setupText?: string;
  docKind?: "brief" | "proposal";
}) {
  const { run, pending } = useAction();
  // "Baseline 3 · v5" → "agreed version 5" (plain words, DIRECTION-V3 §10)
  const newerNo = newerBaselineLabel ? /v(\d+)\s*$/i.exec(newerBaselineLabel)?.[1] : undefined;
  const newerWord = newerNo ? `agreed version ${newerNo}` : "the newest agreed version";
  const [confirm, setConfirm] = useState<null | "archive" | "repin" | "reopen" | "ready">(null);
  const noun = docKind === "brief" ? "brief" : "proposal";
  const markReady = async () => {
    const r = await run(markReadyAction, { proposalId }, { success: (d) => (d.documentLabel ? `Marked ready. Client document issued (${d.documentLabel}).` : "Marked ready to send") });
    if (r.ok && r.data.issueError) toast.error(`The client document was not issued: ${r.data.issueError}`);
    return r.ok;
  };
  const [decisionOpen, setDecisionOpen] = useState(false);
  const editable = status === "draft" || status === "in_review";
  // Phones (DIRECTION.md §10): the bar's raised node is the proposal's primary action.
  useMobileNode(
    editable
      ? { label: "Mark ready", icon: Check, when: ["engine"], disabled: pending || blockingReasons.length > 0, onSelect: () => (hasClientDocument ? void markReady() : setConfirm("ready")) }
      : status === "ready"
        ? { label: "Record as sent", icon: Send, when: ["engine"], disabled: pending, onSelect: () => void run(markSentAction, { proposalId }, { success: (d) => `Recorded as sent to the client (${d.documentLabel})` }) }
        : status === "sent"
          ? { label: "Record client decision", icon: Check, when: ["engine"], disabled: pending, onSelect: () => setDecisionOpen(true) }
          : null,
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {editable && (
        <Button
          variant="node"
          size="lg"
          className="hidden md:inline-flex"
          aria-disabled={pending || blockingReasons.length > 0 || undefined}
          title={blockingReasons.length ? `Before it is ready: ${blockingReasons.join("; ")}` : undefined}
          onClick={() => !pending && blockingReasons.length === 0 && (hasClientDocument ? void markReady() : setConfirm("ready"))}
        >
          Mark ready
        </Button>
      )}
      {status === "ready" && (
        <Button variant="node" size="lg" className="hidden md:inline-flex" aria-disabled={pending || undefined} onClick={() => !pending && run(markSentAction, { proposalId }, { success: (d) => `Recorded as sent to the client (${d.documentLabel})` })}>
          Record as sent
        </Button>
      )}
      {status === "sent" && (
        <Button variant="node" size="lg" className="hidden md:inline-flex" aria-disabled={pending || undefined} onClick={() => !pending && setDecisionOpen(true)}>
          Record client decision
        </Button>
      )}
      {status !== "archived" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-lg" aria-label={`More ${noun} actions`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {editable && stale && (
              <DropdownMenuItem onSelect={() => setConfirm("repin")}>
                <RefreshCcw /> Move to {newerWord}
              </DropdownMenuItem>
            )}
            {(status === "ready" || status === "sent" || status === "accepted") && (
              <DropdownMenuItem
                onSelect={() =>
                  run(prepareClientDocumentAction, { proposalId }, { success: (d) => (d.changed ? `Issued ${d.documentNumber} ${d.label}` : `${d.documentNumber} ${d.label} is already up to date`) })
                }
              >
                <FileOutput /> {hasClientDocument ? "Re-issue client document" : "Issue client document"}
              </DropdownMenuItem>
            )}
            {(status === "ready" || status === "sent" || status === "declined") && (
              <DropdownMenuItem onSelect={() => setConfirm("reopen")}>
                <RotateCcw /> Reopen as draft
              </DropdownMenuItem>
            )}
            {(editable && stale) || status === "ready" || status === "sent" || status === "declined" || status === "accepted" ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirm("archive")}>
              <Archive /> Archive {noun}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <ConfirmDialog
        open={confirm === "archive"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Archive this ${noun}?`}
        description="It leaves the project's list and any open reviews are cancelled. The history and prices are kept."
        confirmLabel="Archive"
        destructive
        onConfirm={async () => (await run(archiveProposalAction, { proposalId }, { success: docKind === "brief" ? "Brief archived" : "Proposal archived" })).ok}
      />
      <ConfirmDialog
        open={confirm === "ready"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Mark ready and issue the client document?"
        description={`Issuing fixes the setup${setupText ? `: ${setupText}` : ""}. After this the type, versions and pricing setting cannot change, even if you reopen it as a draft; a different setup needs a new client document.`}
        confirmLabel="Mark ready and issue"
        onConfirm={markReady}
      />
      <ConfirmDialog
        open={confirm === "repin"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Move to ${newerWord}?`}
        description="Each version keeps every requirement that still exists. Removed requirements leave the scope; you place new ones yourself. Check prices again afterwards."
        confirmLabel="Move proposal"
        onConfirm={async () =>
          (
            await run(repinBaselineAction, { proposalId }, {
              success: (d) => `Now on ${d.label}${d.dropped ? `; ${d.dropped} line${d.dropped === 1 ? "" : "s"} dropped` : ""}${d.added ? `; ${d.added} new to place` : ""}`,
            })
          ).ok
        }
      />
      <ConfirmDialog
        open={confirm === "reopen"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Reopen as a draft?"
        description={`Versions, scope, the text and prices become editable again. The setup stays fixed${setupText ? ` (${setupText})` : ""} because the client document has been issued. Mark it ready once more before sending a new version.`}
        confirmLabel="Reopen"
        onConfirm={async () => (await run(reopenDraftAction, { proposalId }, { success: "Reopened as a draft" })).ok}
      />
      <DecisionDialog open={decisionOpen} onOpenChange={setDecisionOpen} proposalId={proposalId} tiers={tiers} />
    </div>
  );
}

function DecisionDialog({ open, onOpenChange, proposalId, tiers }: { open: boolean; onOpenChange: (o: boolean) => void; proposalId: string; tiers: { id: string; name: string }[] }) {
  const { run, pending, fieldError } = useAction();
  const [choice, setChoice] = useState<string>(tiers[0]?.id ?? "declined");
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const declined = choice === "declined";
            const r = await run(
              recordDecisionAction,
              { proposalId, decision: declined ? "declined" : "accepted", tierId: declined ? null : choice, note },
              { success: declined ? "Recorded as declined" : "Recorded as accepted" },
            );
            if (r.ok) onOpenChange(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>Record the client&apos;s decision</DialogTitle>
            <DialogDescription>Which option did the client choose? This closes the proposal.</DialogDescription>
          </DialogHeader>
          <RadioGroup value={choice} onValueChange={setChoice} className="my-4 gap-2">
            {tiers.map((t) => (
              <Label key={t.id} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft">
                <RadioGroupItem value={t.id} /> Accepted {t.name}
              </Label>
            ))}
            <Label className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft">
              <RadioGroupItem value="declined" /> Declined
            </Label>
          </RadioGroup>
          <Label htmlFor="decision-note" className="mb-1.5">
            Note <span className="font-normal text-ink-muted">(optional)</span>
          </Label>
          <Textarea id="decision-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="What the client said, and what happens next" />
          {fieldError("tierId") && <p className="mt-1 text-cell text-bad">{fieldError("tierId")}</p>}
          <DialogFooter className="mt-4">
            <Button type="button" variant="quiet" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              Record decision
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
