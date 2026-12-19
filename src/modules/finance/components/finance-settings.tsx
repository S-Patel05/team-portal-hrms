"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { saveCategoryAction, saveVendorAction, updateFinanceSettingsAction } from "../actions";
import { FormRow, SavingLine, SubmitButton, useActionSubmit } from "@/modules/payroll/components/form-kit";
import { useRegion } from "@/components/shell/region-context";

const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

/** The approval threshold: one field, Save as the screen's node. */
export function ThresholdForm({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const { baseCurrency } = useRegion();
  const { run, pending, errors } = useActionSubmit();
  const dirty = value !== initial;
  return (
    <form
      className="flex max-w-[560px] flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => updateFinanceSettingsAction({ approvalThreshold: value }), { success: `Expenses above ${baseCurrency} ${value} now go to an approver` });
      }}
    >
      <FormRow label={`Approval threshold, ${baseCurrency}`} htmlFor="threshold" error={errors.approvalThreshold} hint={`Expenses whose ${baseCurrency} value is above this go to the approval inbox`} className="w-72">
        <Input id="threshold" inputMode="decimal" className="tabular" value={value} onChange={(e) => setValue(e.target.value)} />
      </FormRow>
      <SubmitButton pending={pending} variant="node" className={cn("mb-[1.6rem]", NODE_ON_PHONE)} disabled={!dirty}>
        Save threshold
      </SubmitButton>
    </form>
  );
}

interface Row {
  id: string;
  name: string;
  detail: string | null;
  archived: boolean;
  count: number;
}

function NamedRow({ row, kind }: { row: Row; kind: "category" | "vendor" }) {
  const [name, setName] = useState(row.name);
  const [detail, setDetail] = useState(row.detail ?? "");
  const [archived, setArchived] = useState(row.archived);
  const dirty = name !== row.name || detail !== (row.detail ?? "") || archived !== row.archived;
  const { run, pending, errors } = useActionSubmit();
  const save = () =>
    run(() => (kind === "category" ? saveCategoryAction({ id: row.id, name, description: detail, archived }) : saveVendorAction({ id: row.id, name, website: detail, archived })), {
      success: `${name} saved`,
    });
  return (
    <TableRow className={cn("relative fine:hover:bg-transparent", archived && "text-ink-muted")}>
      <TableCell className="h-10 pl-5">
        <Input aria-label="Name" className="h-8 max-w-64" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name)} />
      </TableCell>
      <TableCell className="h-10">
        <Input aria-label={kind === "category" ? "Description" : "Website"} className="h-8" value={detail} onChange={(e) => setDetail(e.target.value)} />
      </TableCell>
      <TableCell className="tabular h-10 text-right text-cell text-ink-muted">{row.count}</TableCell>
      <TableCell className="h-10">
        <Switch checked={!archived} onCheckedChange={(v) => setArchived(!v)} aria-label={`${row.name} active`} />
      </TableCell>
      <TableCell className="h-10 pr-5 text-right">
        {dirty && (
          <SubmitButton type="button" size="sm" variant="outline" pending={pending} onClick={() => void save()}>
            Save
          </SubmitButton>
        )}
        <SavingLine active={pending} />
      </TableCell>
    </TableRow>
  );
}

/** Categories or vendors as an operate table with inline inputs; a one-line add form under a rule. */
export function NamedList({ rows, kind }: { rows: Row[]; kind: "category" | "vendor" }) {
  const [name, setName] = useState("");
  const [detail, setDetail] = useState("");
  const { run, pending, errors } = useActionSubmit();
  return (
    <div className="space-y-5">
      <div className="-mx-5 overflow-x-auto">
        <Table>
          <caption className="sr-only">{kind === "category" ? "Expense categories" : "Vendors"}</caption>
          <TableHeader>
            <TableRow className="fine:hover:bg-transparent">
              <TableHead className="pl-5">Name</TableHead>
              <TableHead>{kind === "category" ? "Description" : "Website"}</TableHead>
              <TableHead className="text-right">Expenses</TableHead>
              <TableHead>Active</TableHead>
              <TableHead className="pr-5">
                <span className="sr-only">Save</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <NamedRow key={r.id} row={r} kind={kind} />
            ))}
          </TableBody>
        </Table>
      </div>
      <form
        className="flex flex-wrap items-end gap-3 border-t border-line pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => (kind === "category" ? saveCategoryAction({ name, description: detail }) : saveVendorAction({ name, website: detail })), {
            success: kind === "category" ? `${name} added as a category` : `${name} added as a vendor`,
            onSuccess: () => {
              setName("");
              setDetail("");
            },
          });
        }}
      >
        <FormRow label={kind === "category" ? "New category" : "New vendor"} htmlFor={`new-${kind}`} error={errors.name} className="min-w-52 flex-1">
          <Input id={`new-${kind}`} value={name} onChange={(e) => setName(e.target.value)} />
        </FormRow>
        <FormRow label={kind === "category" ? "Description" : "Website"} htmlFor={`new-${kind}-d`} error={errors.website} optional className="min-w-52 flex-1">
          <Input id={`new-${kind}-d`} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </FormRow>
        <SubmitButton pending={pending} variant="outline">
          {kind === "category" ? "Add category" : "Add vendor"}
        </SubmitButton>
      </form>
    </div>
  );
}
