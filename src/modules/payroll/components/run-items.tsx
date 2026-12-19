"use client";

import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { MoneyText } from "@/components/shell/money-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { fromMajor, money, type MoneyDTO, type Currency } from "@/platform/money";
import { toast } from "sonner";
import { addRunItemAction, removeRunItemAction, updateRunItemAction } from "../actions";
import { itemTotals } from "../calc";
import { AmountRow, FormAlert, FormRow, SubmitButton, useActionSubmit, useDrawerSide, useSubmitChord } from "./form-kit";
import { inputAmount, splitPayrollName as splitName, tenthsLabel } from "./format";
import { UserAvatar } from "@/components/shell/user-avatar";

export interface ItemLineDTO {
  lineTypeId: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  amount: MoneyDTO;
  source: string;
  note: string | null;
}

export interface ItemDTO {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  teamName: string | null;
  gross: MoneyDTO;
  deductions: MoneyDTO;
  net: MoneyDTO;
  workingDays: number;
  lopDaysTenths: number;
  lopSource: string;
  leaveBalanceTenths: number | null;
  note: string | null;
  /** Placeholder legal name awaiting verification: blocks submit and publish. */
  legalNameNeedsReview?: boolean;
  lines: ItemLineDTO[];
}

export interface CatalogueDTO {
  id: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  recurring: boolean;
}

function safeAmount(v: string, currency: Currency): number {
  try {
    const m = fromMajor(v || "0", currency);
    return m.amount >= 0 ? m.amount : 0;
  } catch {
    return 0;
  }
}

/** Edit one person's lines in the drawer (480px side panel; bottom sheet on phones). */
function ItemEditor({ runId, item, catalogue, onClose }: { runId: string; item: ItemDTO; catalogue: CatalogueDTO[]; onClose: () => void }) {
  const initial = useMemo(() => Object.fromEntries(catalogue.map((c) => [c.id, inputAmount(item.lines.find((l) => l.lineTypeId === c.id)?.amount)])), [catalogue, item.lines]);
  const [amounts, setAmounts] = useState<Record<string, string>>(initial);
  const [lopDays, setLopDays] = useState(tenthsLabel(item.lopDaysTenths));
  const [note, setNote] = useState(item.note ?? "");
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const editable = catalogue.filter((c) => c.code !== "lop");
  const currency = item.net.currency;
  const preview = itemTotals(
    editable.map((c) => ({ kind: c.kind, amount: money(safeAmount(amounts[c.id], currency), currency) })),
    currency,
  );
  const lopLine = item.lines.find((l) => l.code === "lop");

  return (
    <form
      ref={formRef}
      className="flex h-full min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            updateRunItemAction({
              runId,
              itemId: item.id,
              lopDays,
              note,
              lines: editable.map((c) => ({ lineTypeId: c.id, amount: amounts[c.id] ?? "" })),
            }),
          { success: `${item.name}’s lines updated`, onSuccess: onClose },
        );
      }}
    >
      <SheetHeader>
        <SheetTitle>{item.name}</SheetTitle>
        <SheetDescription>
          {item.employeeCode} · {item.designation}. Amounts are in {item.net.currency} for the month. The unpaid leave deduction is worked out from the days when you save.
        </SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        {(["earning", "deduction"] as const).map((kind) => (
          <fieldset key={kind}>
            <legend className="kw-sub kw-sub--dense mb-1 text-ink">{kind === "earning" ? "Earnings" : "Deductions"}</legend>
            <div className="ledger">
              {editable
                .filter((c) => c.kind === kind)
                .map((c) => (
                  <AmountRow key={c.id} id={`amt-${c.id}`} label={c.label} value={amounts[c.id] ?? ""} error={errors[`line.${c.id}`]} onChange={(v) => setAmounts((a) => ({ ...a, [c.id]: v }))} />
                ))}
            </div>
          </fieldset>
        ))}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Unpaid leave days" htmlFor="lop-days" error={errors.lopDays} hint={`Of ${item.workingDays} working days · ${item.lopSource === "leave" ? "from approved leave" : "entered by hand"}`}>
            <Input id="lop-days" inputMode="decimal" className="tabular" value={lopDays} onChange={(e) => setLopDays(e.target.value)} />
          </FormRow>
          <div>
            <p className="text-ui text-ink">Unpaid-leave deduction</p>
            <p className="tabular mt-2 text-body text-ink">{lopLine ? <MoneyText value={lopLine.amount} /> : <span className="text-ink-2">None</span>}</p>
            <p className="mt-1 text-meta text-ink-2">Recalculated when you save</p>
          </div>
        </div>
        <FormRow label="Note on this line" htmlFor="item-note" optional>
          <Textarea id="item-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormRow>
        <Ledger aria-live="polite">
          <LedgerRow label="Total before deductions" value={<MoneyText value={preview.gross} />} />
          <LedgerRow label="Deductions before unpaid leave" value={<MoneyText value={preview.deductions} />} />
          <LedgerRow label="Take-home before unpaid leave" value={<MoneyText value={preview.net} className="font-medium" />} />
        </Ledger>
        <FormAlert message={Object.keys(errors).length ? null : formError} />
      </div>
      <SheetFooter className="flex-row items-center justify-between gap-3 border-t border-line">
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          Save lines
        </SubmitButton>
      </SheetFooter>
    </form>
  );
}

export function RunItems({
  runId,
  items,
  catalogue,
  editable,
  addable,
  selfEmployeeId = null,
}: {
  runId: string;
  items: ItemDTO[];
  catalogue: CatalogueDTO[];
  editable: boolean;
  addable: { id: string; name: string; code: string }[];
  /** The viewer's own line is never editable by them (another preparer must change it). */
  selfEmployeeId?: string | null;
}) {
  const [editing, setEditing] = useState<ItemDTO | null>(null);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const side = useDrawerSide();
  const canEdit = (i: ItemDTO) => editable && i.employeeId !== selfEmployeeId;

  const columns = useMemo(() => {
    const col = dataTableColumns<ItemDTO>();
    return col.columns([
      col.accessor("name", {
        header: "Person",
        cell: (c) => {
          const i = c.row.original;
          const n = splitName(i.name);
          return (
            <div className="flex min-w-52 items-start gap-3 py-1">
              <UserAvatar name={n.work} size="sm" className="mt-0.5" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">{n.work}</p>
                <p className="truncate mt-0.5 text-meta text-ink-2">
                  Name on slip: {n.legal}
                  {i.teamName ? ` · ${i.teamName}` : ""}
                </p>
                {i.note && <p className="truncate mt-0.5 text-meta text-ink-2">{i.note}</p>}
                {i.legalNameNeedsReview && (
                  <StatusBadge tone="warning" fix className="mt-1">
                    Legal name needs review
                  </StatusBadge>
                )}
              </div>
            </div>
          );
        },
      }),
      col.accessor((r) => r.gross.amount, { id: "gross", header: "Before deductions", cell: (c) => <MoneyText value={c.row.original.gross} /> }),
      col.accessor((r) => r.deductions.amount, { id: "deductions", header: "Deductions", cell: (c) => <MoneyText value={c.row.original.deductions} muted /> }),
      col.accessor((r) => r.net.amount, { id: "net", header: "Take-home", cell: (c) => <MoneyText value={c.row.original.net} className="font-medium" /> }),
      col.accessor("lopDaysTenths", { header: "Unpaid leave", cell: (c) => <span className={c.getValue() ? "tabular" : "tabular text-ink-2"}>{c.getValue() ? tenthsLabel(c.getValue()) : "0"}</span> }),
      col.display({
        id: "oneoffs",
        header: "Extras this month",
        cell: (c) => {
          const i = c.row.original;
          const oneOffs = i.lines.filter((l) => l.source === "manual" || (l.code !== "lop" && !catalogue.find((x) => x.id === l.lineTypeId)?.recurring));
          return oneOffs.length ? (
            <span className="text-ink-2">
              {oneOffs.map((l, k) => (
                <span key={l.lineTypeId}>
                  {k > 0 && " · "}
                  {l.label} <MoneyText value={l.amount} className="text-ink" />
                </span>
              ))}
            </span>
          ) : (
            <span className="text-ink-2">—</span>
          );
        },
      }),
      ...(editable
        ? [
            col.display({
              id: "actions",
              header: () => <span className="sr-only">Actions</span>,
              cell: (c) => {
                const i = c.row.original;
                if (i.employeeId === selfEmployeeId) return <span className="block text-right text-micro font-normal text-ink-2">Your own pay. Someone else edits it.</span>;
                return (
                  <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="quiet" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>
                      Edit
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="quiet" className="text-ink-2" aria-label={`Remove ${i.name} from this run`}>
                          Remove
                        </Button>
                      }
                      title={`Remove ${i.name} from this run?`}
                      description="They will not be paid in this run. The reason is recorded in the audit log."
                      confirmLabel="Remove"
                      destructive
                      onConfirm={async () => {
                        const r = await removeRunItemAction({ runId, itemId: i.id, reason: "Excluded by the preparer before review" });
                        if (!r.ok) {
                          toast.error(r.error.message);
                          return false;
                        }
                        toast.success(`${i.name} removed from the run`);
                      }}
                    />
                  </div>
                );
              },
            }),
          ]
        : []),
    ]);
  }, [catalogue, editable, runId, selfEmployeeId]);

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={items}
        caption="Each person’s pay this month"
        stickyHeader={false}
        getRowId={(r) => r.id}
        onRowClick={editable ? (r) => (canEdit(r) ? setEditing(r) : undefined) : undefined}
        pageSize={50}
        mobileCard={(i) => (
          <button type="button" disabled={!canEdit(i)} onClick={() => setEditing(i)} className="flex w-full items-center justify-between gap-3 rounded-sm text-left disabled:cursor-default">
            <UserAvatar name={splitName(i.name).work} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui font-semibold text-ink">{splitName(i.name).work}</span>
              <span className="mt-0.5 block text-meta text-ink-2">
                Name on slip: {splitName(i.name).legal}
                {i.lopDaysTenths ? ` · ${tenthsLabel(i.lopDaysTenths)} unpaid days` : ""}
              </span>
              {i.legalNameNeedsReview && (
                <StatusBadge tone="warning" className="mt-1">
                  Legal name needs review
                </StatusBadge>
              )}
            </span>
            <span className="flex shrink-0 flex-col items-end">
              <MoneyText value={i.net} className="font-medium" />
              <span className="text-meta font-normal text-ink-2">take-home</span>
            </span>
          </button>
        )}
      />

      {editable && addable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={adding} onValueChange={(v) => setAdding(v ?? "")}>
            <SelectTrigger className="w-72" aria-label="Add a person to this run">
              <SelectValue placeholder="Add someone who is missing…" />
            </SelectTrigger>
            <SelectContent>
              {addable.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name} · {a.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            aria-disabled={!adding || busy || undefined}
            disabled={!adding || busy}
            onClick={async () => {
              setBusy(true);
              const r = await addRunItemAction({ runId, employeeId: adding });
              setBusy(false);
              if (!r.ok) toast.error(r.error.message);
              else {
                toast.success("Added to the run");
                setAdding("");
              }
            }}
          >
            Add to run
          </Button>
        </div>
      )}

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent side={side} className={side === "bottom" ? "h-[82dvh]" : "w-full sm:max-w-lg"}>
          {editing && <ItemEditor runId={runId} item={editing} catalogue={catalogue} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
