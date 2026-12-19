"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import type { PeopleListRow } from "../services/people";
import { EMPLOYMENT_TYPE_LABELS, type EmploymentType } from "../fields";

const col = dataTableColumns<PeopleListRow>();

/**
 * People records (DIRECTION.md §11.4): an operate table on the floor. Legal names appear only
 * here and on the record (this list is people.manage only); state is a glyph and a word.
 */
export function PeopleTable({ rows, status }: { rows: PeopleListRow[]; status: string }) {
  const router = useRouter();
  const columns = useMemo(
    () =>
      col.columns([
        // Searchable by work name, legal name and email.
        col.accessor((r) => `${r.name} ${r.legalName} ${r.email} ${r.code} ${r.designation}`, {
          id: "name",
          header: "Person",
          sortFn: (a: { original: PeopleListRow }, b: { original: PeopleListRow }) => a.original.name.localeCompare(b.original.name),
          cell: (c) => {
            const r = c.row.original;
            const pseudonym = r.workName && r.legalName.toLowerCase() !== r.name.toLowerCase();
            return (
              <span className="flex min-w-[14rem] items-center gap-3 py-1">
                <UserAvatar name={r.name} src={r.photoUrl} size="sm" />
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <Link href={`/people/${r.id}`} className="truncate rounded-[4px] font-semibold text-ink fine:hover:underline" onClick={(e) => e.stopPropagation()}>
                      {r.name}
                    </Link>
                    {r.isOwner && <Badge variant="secondary">Owner</Badge>}
                  </span>
                  <span className="block max-w-[18rem] truncate text-meta text-ink-2">
                    {r.designation} · {ROLE_LABELS[r.role]}
                  </span>
                  {pseudonym && (
                    <span className="block max-w-[18rem] truncate text-meta text-ink-2" title="Legal name: payroll and HR only">
                      Name on slip: {r.legalName}
                    </span>
                  )}
                </span>
              </span>
            );
          },
        }),
        col.accessor("code", { header: "Employee id", cell: (c) => <span className="tabular text-ink-2">{c.getValue()}</span> }),
        col.accessor((r) => (r.teams.find((t) => t.isPrimary) ?? r.teams[0])?.name ?? "", {
          id: "team",
          header: "Team",
          cell: (c) => {
            const r = c.row.original;
            const primary = r.teams.find((t) => t.isPrimary) ?? r.teams[0];
            if (!primary) return <span className="text-ink-2">No team yet</span>;
            return (
              <span className="block max-w-[12rem]">
                <span className="block truncate">{primary.name}</span>
                {r.teams.length > 1 && <span className="block text-meta text-ink-2">and {r.teams.length - 1} more</span>}
              </span>
            );
          },
        }),
        col.accessor("managerName", {
          header: "Reports to",
          cell: (c) => {
            const r = c.row.original;
            return (
              <span className="block">
                <span className="block truncate">{c.getValue() ?? <span className="text-ink-2">Nobody</span>}</span>
                <span className="block text-meta text-ink-2">{EMPLOYMENT_TYPE_LABELS[r.employmentType as EmploymentType] ?? r.employmentType}</span>
              </span>
            );
          },
        }),
        col.accessor("status", {
          header: "Status",
          cell: (c) => {
            const r = c.row.original;
            const onb = r.openChecklists.find((x) => x.kind === "onboarding");
            const off = r.openChecklists.find((x) => x.kind === "offboarding");
            return (
              <span className="flex min-w-[9rem] flex-col items-start gap-1">
                {off ? (
                  <StatusBadge tone="wait">
                    Leaving · <span className="tabular">{off.done} of {off.total}</span>
                  </StatusBadge>
                ) : onb ? (
                  <StatusBadge tone="info">
                    Starting · <span className="tabular">{onb.done} of {onb.total}</span>
                  </StatusBadge>
                ) : (
                  <StatusBadge status={r.status} />
                )}
                {r.legalNameNeedsReview && (
                  <StatusBadge tone="wait" fix>
                    Check legal name
                  </StatusBadge>
                )}
              </span>
            );
          },
        }),
      ]),
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Employee records"
      searchable
      searchPlaceholder="Filter by name, legal name, id or email"
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/people/${r.id}`)}
      initialSort={[{ id: "name", desc: false }]}
      flush
      stickyHeader={false}
      mobileCard={(r) => {
        const onb = r.openChecklists.find((x) => x.kind === "onboarding");
        const off = r.openChecklists.find((x) => x.kind === "offboarding");
        const team = (r.teams.find((t) => t.isPrimary) ?? r.teams[0])?.name;
        return (
          <Link href={`/people/${r.id}`} className="flex min-h-14 items-center gap-3 rounded-[var(--r-tile)] py-1">
            <UserAvatar name={r.name} src={r.photoUrl} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-row text-ink">{r.name}</span>
              <span className="block truncate text-meta text-ink-2">
                {r.designation}
                {team ? ` · ${team}` : ""}
              </span>
            </span>
            {off ? (
              <StatusBadge tone="wait" size="sm">
                Leaving
              </StatusBadge>
            ) : onb ? (
              <StatusBadge tone="info" size="sm">
                Starting
              </StatusBadge>
            ) : r.legalNameNeedsReview ? (
              <StatusBadge tone="wait" fix size="sm">
                Check name
              </StatusBadge>
            ) : r.status !== "active" ? (
              <StatusBadge status={r.status} size="sm" />
            ) : null}
          </Link>
        );
      }}
      empty={
        <EmptyState
          compact
          piece="node"
          title={status === "active" ? "No active people yet." : status === "inactive" ? "No one is deactivated." : status === "archived" ? "No archived records." : "No records yet."}
          description={status === "active" ? "Add the first person and their onboarding starts from the record." : "People you deactivate or archive show up here, with everything kept."}
          action={
            status === "active" ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/people/new">Add person</Link>
              </Button>
            ) : undefined
          }
        />
      }
    />
  );
}
