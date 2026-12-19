"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns, type DataTableColumn } from "@/components/shell/data-table";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { dueRisk, dueWords, fmtProjectDay } from "../format";
import { CLIENT_STATUS_LABELS, PROJECT_STATUSES, PROJECT_STATUS_LABELS, PROJECT_STATUS_TONES, PROJECT_TYPE_LABELS } from "../labels";
import type { ProjectStatus, ProjectType } from "../schema";

type ClientStatus = "prospect" | "active" | "archived";

/**
 * Airport-board tables for the client-work lists (DIRECTION-V3 §9 Table): the client's square avatar,
 * the name with a readable second line, a stage badge in a fixed column, the owner's face, the deadline
 * with its meaning in words, whole-row click and J/K/↵; each row becomes a card on phones.
 */

export interface ProjectRow {
  id: string;
  name: string;
  code: string;
  type: ProjectType;
  status: ProjectStatus;
  clientName: string;
  deadline: string | null;
  ownerName: string;
  sourceCount: number;
  memberCount: number;
  updatedAt: string;
}

export interface ClientRow {
  id: string;
  name: string;
  status: ClientStatus;
  industry: string | null;
  location: string | null;
  primaryContact: string | null;
  projectCount: number;
}

const pc = dataTableColumns<ProjectRow>();
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

function DueCell({ deadline, status }: { deadline: string | null; status: ProjectStatus }) {
  if (!deadline) return <span className="text-ink-2">No deadline</span>;
  const risk = dueRisk(deadline, status);
  const date = <span className="tabular">{fmtProjectDay(deadline)}</span>;
  if (!risk) return date;
  return (
    <span className="flex flex-col items-start gap-1 leading-tight">
      {date}
      <StatusBadge tone={risk === "late" ? "danger" : "warning"} size="sm">
        {dueWords(deadline)}
      </StatusBadge>
    </span>
  );
}

function projectColumns(timeZone: string): DataTableColumn<ProjectRow>[] {
  return pc.columns([
    pc.accessor("name", {
      header: "Project",
      cell: (c) => (
        <span className="flex min-w-0 items-center gap-3">
          <UserAvatar name={c.row.original.clientName} shape="project" size="sm" />
          <span className="flex min-w-0 flex-col leading-tight">
            <Link href={`/projects/${c.row.original.id}`} className="truncate font-semibold text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline" onClick={(e) => e.stopPropagation()}>
              {c.getValue()}
            </Link>
            <span className="mt-0.5 truncate text-meta text-ink-2">
              {c.row.original.clientName} · {PROJECT_TYPE_LABELS[c.row.original.type]}
            </span>
          </span>
        </span>
      ),
    }),
    pc.accessor("status", {
      header: "Stage",
      cell: (c) => <StatusBadge tone={PROJECT_STATUS_TONES[c.row.original.status]}>{PROJECT_STATUS_LABELS[c.row.original.status]}</StatusBadge>,
    }),
    pc.accessor("ownerName", {
      header: "Owner",
      cell: (c) => (
        <span className="flex min-w-0 items-center gap-2">
          <UserAvatar name={c.getValue()} size="xs" />
          <span className="truncate">{c.getValue()}</span>
        </span>
      ),
    }),
    pc.accessor("deadline", { header: "Due", cell: (c) => <DueCell deadline={c.getValue()} status={c.row.original.status} /> }),
    pc.accessor("sourceCount", {
      header: "Files and people",
      cell: (c) => (
        <span className="tabular text-ink-2">
          {n(c.getValue(), "file")} · {n(c.row.original.memberCount, "person", "people")}
        </span>
      ),
    }),
    pc.accessor("updatedAt", {
      header: "Last change",
      cell: (c) => (
        <span className="text-ink-2">
          <DateTimeText value={c.getValue()} timeZone={timeZone} format="relative" />
        </span>
      ),
    }),
  ]);
}

export function ProjectsTable({ rows, timeZone }: { rows: ProjectRow[]; timeZone: string }) {
  const router = useRouter();
  const [stage, setStage] = useState<ProjectStatus | "all">("all");
  const shown = useMemo(() => (stage === "all" ? rows : rows.filter((r) => r.status === stage)), [rows, stage]);
  const chips = [
    { id: "all", label: "All stages", count: rows.length, active: stage === "all", onSelect: () => setStage("all") },
    ...PROJECT_STATUSES.filter((st) => rows.some((r) => r.status === st)).map((st) => ({
      id: st,
      label: PROJECT_STATUS_LABELS[st],
      count: rows.filter((r) => r.status === st).length,
      active: stage === st,
      onSelect: () => setStage(st),
    })),
  ];
  return (
    <DataTable
      caption="Client projects"
      columns={projectColumns(timeZone)}
      data={shown}
      chips={chips.length > 2 ? chips : undefined}
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/projects/${r.id}`)}
      pageSize={50}
      stickyHeader={false}
      mobileCard={(p) => {
        const risk = dueRisk(p.deadline, p.status);
        return (
          <Link href={`/projects/${p.id}`} className="flex min-h-11 items-start gap-3">
            <UserAvatar name={p.clientName} shape="project" size="md" />
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 text-row text-ink">{p.name}</span>
                <StatusBadge tone={PROJECT_STATUS_TONES[p.status]} className="shrink-0">
                  {PROJECT_STATUS_LABELS[p.status]}
                </StatusBadge>
              </span>
              <span className="mt-0.5 block truncate text-meta text-ink-2">
                {p.clientName} · {p.ownerName} owns it
              </span>
              {p.deadline && (
                <span className="mt-2 flex flex-wrap items-center gap-2 text-meta text-ink-2">
                  {risk && (
                    <StatusBadge tone={risk === "late" ? "danger" : "warning"} size="sm">
                      {dueWords(p.deadline)}
                    </StatusBadge>
                  )}
                  <span className="tabular">Due {fmtProjectDay(p.deadline)}</span>
                </span>
              )}
            </span>
          </Link>
        );
      }}
    />
  );
}

const cc = dataTableColumns<ClientRow>();
const clientColumns: DataTableColumn<ClientRow>[] = cc.columns([
  cc.accessor("name", {
    header: "Client",
    cell: (c) => (
      <span className="flex min-w-0 items-center gap-3">
        <UserAvatar name={c.getValue()} shape="project" size="sm" />
        <span className="flex min-w-0 flex-col leading-tight">
          <Link href={`/clients/${c.row.original.id}`} className="truncate font-semibold text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline" onClick={(e) => e.stopPropagation()}>
            {c.getValue()}
          </Link>
          <span className="mt-0.5 truncate text-meta text-ink-2">{[c.row.original.industry, c.row.original.location].filter(Boolean).join(" · ") || "No details yet"}</span>
        </span>
      </span>
    ),
  }),
  cc.accessor("status", { header: "State", cell: (c) => <StatusBadge status={c.row.original.status}>{CLIENT_STATUS_LABELS[c.row.original.status]}</StatusBadge> }),
  cc.accessor("projectCount", { header: "Open projects", cell: (c) => <span className="tabular">{c.getValue()}</span> }),
  cc.accessor("primaryContact", {
    header: "Main contact",
    cell: (c) => {
      const v = c.getValue();
      return v ? (
        <span className="flex min-w-0 items-center gap-2">
          <UserAvatar name={v} size="xs" />
          <span className="truncate">{v}</span>
        </span>
      ) : (
        <span className="text-ink-2">None yet</span>
      );
    },
  }),
]);

export function ClientsTable({ rows }: { rows: ClientRow[] }) {
  const router = useRouter();
  return (
    <DataTable
      caption="Clients"
      columns={clientColumns}
      data={rows}
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/clients/${r.id}`)}
      pageSize={50}
      stickyHeader={false}
      mobileCard={(c) => (
        <Link href={`/clients/${c.id}`} className="flex min-h-11 items-start gap-3">
          <UserAvatar name={c.name} shape="project" size="md" />
          <span className="min-w-0 flex-1">
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 text-row text-ink">{c.name}</span>
              <StatusBadge status={c.status} className="shrink-0">
                {CLIENT_STATUS_LABELS[c.status]}
              </StatusBadge>
            </span>
            <span className="mt-0.5 block truncate text-meta text-ink-2">
              {n(c.projectCount, "open project")} · {c.primaryContact ?? "no contact yet"}
            </span>
          </span>
        </Link>
      )}
    />
  );
}
