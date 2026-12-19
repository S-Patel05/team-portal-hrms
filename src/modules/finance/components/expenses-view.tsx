"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { MoneyText } from "@/components/shell/money-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { FileUpload } from "@/components/shell/file-upload";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Paperclip, Plus } from "lucide-react";
import { toMajorString, type MoneyDTO } from "@/platform/money";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { attachReceiptAction, getReceiptUrlAction, withdrawExpenseAction } from "../actions";
import { DownloadButton, useDrawerSide } from "@/modules/payroll/components/form-kit";
import { isoDateLabel, moneyCode } from "@/modules/payroll/components/format";
import { ExpenseForm, PAYMENT_METHODS, type ExpenseDraft, type Option } from "./expense-form";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";

export interface ExpenseRowDTO {
  id: string;
  description: string;
  categoryId: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
  teamId: string | null;
  teamName: string | null;
  incurredOn: string;
  amount: MoneyDTO;
  usd: MoneyDTO;
  pkr: MoneyDTO;
  fxRate: string;
  fxRateSource: string;
  paymentMethod: string;
  status: "pending_approval" | "approved" | "rejected" | "recorded";
  hasReceipt: boolean;
  notes: string | null;
  decisionComment: string | null;
  createdByName: string | null;
  recurring: boolean;
}

const STATUS: Record<ExpenseRowDTO["status"], { label: string; tone: "warning" | "success" | "danger" | "neutral" }> = {
  pending_approval: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  recorded: { label: "Recorded", tone: "neutral" },
};

const FILTERS = [
  ["all", "All"],
  ["pending_approval", "Awaiting approval"],
  ["approved", "Approved"],
  ["recorded", "Recorded"],
  ["rejected", "Rejected"],
] as const;

const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

const blank = (today: string, currency: string): ExpenseDraft => ({ description: "", categoryId: "", vendorId: "", incurredOn: today, amount: "", currency, paymentMethod: "card", teamId: "", fxRate: "", notes: "" });

/**
 * Expenses as an operate table (§11.8): quick-filter chips with counts, 32px rows, state word with
 * glyph, receipt as a quiet action, edit in a drawer (bottom sheet on phones). Record expense is
 * the one node.
 */
export function ExpensesView({
  rows,
  categories,
  vendors,
  teams,
  canManage,
  threshold,
  today,
}: {
  rows: ExpenseRowDTO[];
  categories: Option[];
  vendors: Option[];
  teams: Option[];
  canManage: boolean;
  threshold: string;
  today: string;
}) {
  const params = useSearchParams();
  const region = useRegion();
  const base = region.baseCurrency;
  const payout = payoutCurrencyOf(region);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [editing, setEditing] = useState<ExpenseDraft | null>(params.get("new") === "1" && canManage ? blank(today, base) : null);
  const [attachFor, setAttachFor] = useState<ExpenseRowDTO | null>(null);
  const focus = params.get("expense");
  const side = useDrawerSide();
  const data = useMemo(() => rows.filter((r) => filter === "all" || r.status === filter), [rows, filter]);
  useMobileNode(canManage ? { label: "Record expense", icon: Plus, onSelect: () => setEditing(blank(today, base)) } : null);

  const columns = useMemo(() => {
    const col = dataTableColumns<ExpenseRowDTO>();
    return col.columns([
      col.accessor("incurredOn", { header: "Date", cell: (c) => <span className="tabular whitespace-nowrap">{isoDateLabel(c.getValue())}</span> }),
      col.accessor("description", {
        header: "Expense",
        cell: (c) => {
          const r = c.row.original;
          return (
            <div className="min-w-48 py-1">
              <p className="truncate text-row font-medium text-ink">{r.description}</p>
              <p className="truncate mt-0.5 text-cell text-ink-muted">
                {r.categoryName}
                {r.vendorName ? ` · ${r.vendorName}` : ""}
                {r.teamName ? ` · ${r.teamName}` : ""}
                {r.recurring ? " · recurring" : ""} · {PAYMENT_METHODS[r.paymentMethod] ?? r.paymentMethod}
                {r.decisionComment && r.status !== "recorded" ? ` · “${r.decisionComment}”` : ""}
              </p>
            </div>
          );
        },
      }),
      col.accessor((r) => r.usd.amount, {
        id: "usd",
        header: base,
        cell: (c) => (
          <span className="inline-flex flex-col items-end">
            <MoneyText value={c.row.original.usd} />
            {c.row.original.amount.currency !== base && <span className="text-micro font-normal text-ink-muted">at {c.row.original.fxRate}</span>}
          </span>
        ),
      }),
      col.accessor((r) => r.pkr.amount, {
        id: "pkr",
        header: payout,
        cell: (c) => (
          <span className="tabular inline-flex flex-col items-end text-ink">
            {moneyCode(c.row.original.pkr)}
            {c.row.original.amount.currency !== payout && <span className="text-micro font-normal text-ink-muted">at {c.row.original.fxRate}</span>}
          </span>
        ),
      }),
      col.accessor("status", { header: "State", cell: (c) => <StatusBadge tone={STATUS[c.getValue()].tone}>{STATUS[c.getValue()].label}</StatusBadge> }),
      col.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: (c) => {
          const r = c.row.original;
          return (
            <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              {r.hasReceipt ? (
                <DownloadButton getUrl={getReceiptUrlAction.bind(null, { id: r.id })} label="Receipt" icon="none" size="sm" variant="quiet" />
              ) : canManage ? (
                <Button size="sm" variant="outline" onClick={() => setAttachFor(r)} aria-label={`Attach receipt: ${r.description}`}>
                  <Paperclip data-icon="inline-start" />
                  Attach receipt
                </Button>
              ) : (
                <StatusBadge tone="warning" size="sm">
                  No receipt
                </StatusBadge>
              )}
              {canManage && (r.status === "recorded" || r.status === "rejected") && (
                <Button
                  size="sm"
                  variant="quiet"
                  aria-label={`Edit ${r.description}`}
                  onClick={() =>
                    setEditing({
                      id: r.id,
                      description: r.description,
                      categoryId: r.categoryId,
                      vendorId: r.vendorId ?? "",
                      incurredOn: r.incurredOn,
                      amount: toMajorString(r.amount),
                      currency: r.amount.currency,
                      paymentMethod: r.paymentMethod,
                      teamId: r.teamId ?? "",
                      fxRate: r.fxRateSource === "manual" ? r.fxRate : "",
                      notes: r.notes ?? "",
                    })
                  }
                >
                  Edit
                </Button>
              )}
              {canManage && r.status === "pending_approval" && (
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="quiet" className="text-ink-muted" aria-label={`Withdraw ${r.description}`}>
                      Withdraw
                    </Button>
                  }
                  title="Withdraw this expense from approval?"
                  description="The approval request is cancelled. You can edit and resubmit it."
                  confirmLabel="Withdraw"
                  onConfirm={async () => {
                    const res = await withdrawExpenseAction({ id: r.id });
                    if (!res.ok) {
                      toast.error(res.error.message);
                      return false;
                    }
                    toast.success("Withdrawn from approval");
                  }}
                />
              )}
            </div>
          );
        },
      }),
    ]);
  }, [base, canManage, payout]);

  return (
    <div className="space-y-4">
      <DataTable
        columns={columns}
        data={data}
        caption="Expenses"
        stickyHeader={false}
        searchable
        searchPlaceholder="Filter expenses, vendors, categories…"
        getRowId={(r) => r.id}
        selectedId={focus}
        initialSort={[{ id: "incurredOn", desc: true }]}
        toolbar={
          <>
            <div role="group" aria-label="Filter by state" className="flex flex-wrap gap-1">
              {FILTERS.map(([k, l]) => {
                const n = k === "all" ? rows.length : rows.filter((r) => r.status === k).length;
                if (k !== "all" && n === 0) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={filter === k}
                    onClick={() => setFilter(k)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-sm border px-2.5 text-micro font-medium transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:h-11",
                      filter === k ? "border-transparent bg-slab-2 text-ink" : "border-line-strong text-ink-muted fine:hover:text-ink",
                    )}
                  >
                    {l}
                    <span className="tabular font-normal text-ink-muted">{n}</span>
                  </button>
                );
              })}
            </div>
            {canManage && (
              <Button variant="node" className={NODE_ON_PHONE} onClick={() => setEditing(blank(today, base))}>
                Record expense
              </Button>
            )}
          </>
        }
        empty={<p className="px-3 py-6 text-body text-ink-muted">No expenses yet. Finance staff record company spend here with its receipt; anything above the threshold goes to an approver first.</p>}
        mobileCard={(r) => (
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-row font-medium text-ink">{r.description}</span>
              <span className="mt-0.5 block truncate text-cell text-ink-muted">
                {isoDateLabel(r.incurredOn)} · {r.categoryName}
                {r.vendorName ? ` · ${r.vendorName}` : ""}
              </span>
              <span className="mt-1 block">
                <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <MoneyText value={r.usd} />
              <span className="tabular text-micro font-normal text-ink-muted">{moneyCode(r.pkr)}</span>
            </span>
          </div>
        )}
      />

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent side={side} className={side === "bottom" ? "h-[82dvh]" : "w-full sm:max-w-lg"}>
          {editing && <ExpenseForm draft={editing} categories={categories} vendors={vendors} teams={teams} threshold={threshold} onDone={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>

      <Dialog open={attachFor !== null} onOpenChange={(o) => !o && setAttachFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Attach a receipt</DialogTitle>
            <DialogDescription>{attachFor?.description}. Receipts are kept as evidence and cannot be replaced once attached.</DialogDescription>
          </DialogHeader>
          {attachFor && (
            <FileUpload
              action={attachReceiptAction}
              extraFields={{ expenseId: attachFor.id }}
              accept="application/pdf,image/png,image/jpeg,image/webp"
              maxBytes={10 * 1024 * 1024}
              label="Upload receipt"
              onUploaded={() => {
                toast.success("Receipt attached");
                setAttachFor(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
