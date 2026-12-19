"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  columnFilteringFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { LIST_SHORTCUT_EVENT, useShortcutsOptional, type ListShortcutDetail } from "@/platform/shortcuts/context";

/**
 * Feature set used by every DataTable (TanStack Table v9). Build columns with
 * `dataTableColumns<Row>()`:
 *
 *   const col = dataTableColumns<Employee>();
 *   const columns = col.columns([
 *     col.accessor("name", { header: "Name" }),
 *     col.accessor("salary", { header: "Salary", cell: (c) => <MoneyText value={c.getValue()} /> }),
 *   ]);
 *
 * Keep `columns` at module scope or memoized (v9 requires stable inputs).
 */
export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns,
  filterFns,
});

export type DataTableFeatures = typeof dataTableFeatures;
export type DataTableColumn<TData extends RowData> = ColumnDef<DataTableFeatures, TData, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function dataTableColumns<TData extends RowData>() {
  return createColumnHelper<DataTableFeatures, TData>();
}

export type DataTableDensity = "table" | "ledger";

export interface DataTableProps<TData extends RowData> {
  columns: DataTableColumn<TData>[];
  data: TData[];
  /** Accessible caption (visually hidden). */
  caption: string;
  /** Show a search box filtering across columns (`/` focuses it). */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Toolbar content (filters, actions) rendered beside the search. */
  toolbar?: ReactNode;
  /** Rendered when there are no rows at all. */
  empty?: ReactNode;
  pageSize?: number;
  loading?: boolean;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
  initialSort?: { id: string; desc: boolean }[];
  /** Mark rows that need attention (e.g. overdue). */
  rowClassName?: (row: TData) => string | undefined;
  className?: string;
  /** @deprecated use `density="table"` (the default) */
  dense?: boolean;
  /** `table` = 44px rows / 14px cells (operate tables); `ledger` = 48px rows / 15px (dense lists). */
  density?: DataTableDensity;
  /** Column heads stick under the top bar while the page scrolls. */
  stickyHeader?: boolean;
  /** Phone fallback: render each row as a card below `md` instead of a scrolling table. */
  mobileCard?: (row: TData) => ReactNode;
  /** The id of the selected row (Slab 2 + Ink tick + lift). */
  selectedId?: string | null;
  /** Place the table without its card: rows on hairlines only. */
  flush?: boolean;
  /** Filter chips above the table, each with a count (DIRECTION-V2 §2.6). Controlled by the caller. */
  chips?: DataTableChip[];
}

export interface DataTableChip {
  id: string;
  label: string;
  count?: number;
  active?: boolean;
  onSelect: () => void;
}

/** Filter chips with counts: a single-select row of toggle buttons. Usable on its own above any list. */
export function FilterChips({ chips, label = "Filter", className }: { chips: DataTableChip[]; label?: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {chips.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={Boolean(c.active)}
          onClick={c.onSelect}
          className={cn(
            "kw-control inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-ui font-medium transition-colors duration-(--dur-ui) ease-out coarse:h-10",
            c.active ? "border-transparent bg-signal-soft text-signal-text ring-1 ring-[color-mix(in_oklab,var(--signal)_35%,transparent)]" : "border-line-strong bg-slab text-ink-muted fine:hover:bg-slab-2 fine:hover:text-ink",
          )}
        >
          {c.label}
          {c.count !== undefined && (
            <span className={cn("tabular inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-2xs font-semibold", c.active ? "bg-slab text-signal-text" : "bg-slab-2 text-ink-muted")}>{c.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

const EMPTY: never[] = [];

/**
 * Data table (DIRECTION-V2 §2.6): 44px rows, 14px cells, 13px semibold column heads on a grey
 * sticky header, hover rows, selected row in brand tint, filter chips with counts above, a card per
 * row on phones (`mobileCard`). `J` / `K` move, `↵` opens, `/` focuses
 * the filter; the keys are listed in the global "?" shortcuts dialog (shortcuts-dialog.tsx), not
 * under the table. Loading keeps the head and breathes placeholder bars at the final row height.
 */
export function DataTable<TData extends RowData>({
  columns,
  data,
  caption,
  searchable,
  searchPlaceholder = "Filter…",
  toolbar,
  empty,
  pageSize = 25,
  loading,
  onRowClick,
  getRowId,
  initialSort,
  rowClassName,
  className,
  density = "table",
  stickyHeader = true,
  mobileCard,
  selectedId,
  flush,
  chips,
}: DataTableProps<TData>) {
  const [globalFilter, setGlobalFilter] = useState("");
  // Roving row focus, keyed by the visible rows (filter, page) so a change resets it without an effect.
  const [focus, setFocus] = useState<{ key: string; index: number }>({ key: "", index: -1 });
  const stableData = useMemo(() => data ?? EMPTY, [data]);
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const shortcuts = useShortcutsOptional();
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: stableData,
    getRowId,
    globalFilterFn: "includesString",
    initialState: { pagination: { pageIndex: 0, pageSize }, sorting: initialSort ?? [] },
    state: { globalFilter },
    onGlobalFilterChange: (u) => setGlobalFilter(typeof u === "function" ? u(globalFilter) : u),
  });

  const rows = table.getRowModel().rows;
  const filteredCount = table.getFilteredRowModel().rows.length;
  const pageCount = table.getPageCount();
  const { pageIndex } = table.state.pagination;
  const interactive = Boolean(onRowClick);
  const ledger = density === "ledger";
  const rowsKey = `${globalFilter}|${pageIndex}`;
  const focusIndex = focus.key === rowsKey ? focus.index : -1;
  const setFocusIndex = (index: number) => setFocus({ key: rowsKey, index });

  // Roving focus: J / K move between rows, Enter opens, `/` jumps to the filter.
  const focusRow = useCallback((i: number) => {
    const el = bodyRef.current?.querySelectorAll<HTMLTableRowElement>("tr[data-row]")[i];
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  }, []);
  // List actions from the shortcut registry (rebindable, off with the single-key switch).
  const runListAction = (id: string, target: EventTarget | null): boolean => {
    if (!interactive || rows.length === 0) return false;
    if (id === "list.next") {
      const next = Math.min(rows.length - 1, Math.max(0, focusIndex + 1));
      setFocusIndex(next);
      focusRow(next);
      return true;
    }
    if (id === "list.previous") {
      const next = Math.max(0, focusIndex - 1);
      setFocusIndex(next);
      focusRow(next);
      return true;
    }
    if (id === "list.open" && focusIndex >= 0 && (target as HTMLElement | null)?.tagName === "TR") {
      onRowClick?.(rows[focusIndex]!.original);
      return true;
    }
    return false;
  };
  const latest = useRef(runListAction);
  useEffect(() => {
    latest.current = runListAction;
  });
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !shortcuts) return;
    const on = (e: Event) => {
      const { id, target } = (e as CustomEvent<ListShortcutDetail>).detail;
      if (latest.current(id, target)) e.preventDefault();
    };
    el.addEventListener(LIST_SHORTCUT_EVENT, on);
    return () => el.removeEventListener(LIST_SHORTCUT_EVENT, on);
  }, [shortcuts]);

  // Without the app frame's shortcut engine (tests, stand-alone pages): the fixed keys.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (shortcuts) return;
    const target = e.target as HTMLElement;
    const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
    if (!typing && e.key === "/" && searchable) {
      e.preventDefault();
      searchRef.current?.focus();
      return;
    }
    if (typing || !interactive || rows.length === 0) return;
    if (e.key === "j" || e.key === "ArrowDown") {
      if (runListAction("list.next", target)) e.preventDefault();
    } else if (e.key === "k" || e.key === "ArrowUp") {
      if (runListAction("list.previous", target)) e.preventDefault();
    } else if (e.key === "Enter" && runListAction("list.open", target)) {
      e.preventDefault();
    }
  };

  const rowH = ledger ? "h-12" : "h-11";
  const cellText = ledger ? "text-body" : "text-cell";

  const head = (
    <TableHeader className={cn(stickyHeader && "lg:sticky lg:top-(--topbar-h) lg:z-10 [&_th]:bg-slab-2")}>
      {table.getHeaderGroups().map((group) => (
        <TableRow key={group.id} className="fine:hover:bg-transparent">
          {group.headers.map((header) => {
            const canSort = header.column.getCanSort();
            const sorted = header.column.getIsSorted();
            return (
              <TableHead key={header.id} aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : canSort ? "none" : undefined}>
                {header.isPlaceholder ? null : canSort ? (
                  <button
                    type="button"
                    onClick={header.column.getToggleSortingHandler()}
                    className="-mx-1 inline-flex items-center gap-1 rounded-xs px-1 py-0.5 text-colhead font-semibold fine:hover:text-ink"
                  >
                    <table.FlexRender header={header} />
                    {sorted === "asc" ? <ArrowUp className="size-3" aria-hidden /> : sorted === "desc" ? <ArrowDown className="size-3" aria-hidden /> : null}
                  </button>
                ) : (
                  <table.FlexRender header={header} />
                )}
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );

  const body = loading ? (
    <TableBody aria-busy="true">
      {Array.from({ length: Math.min(pageSize, 6) }).map((_, i) => (
        <TableRow key={`s${i}`} className="fine:hover:bg-transparent">
          {columns.map((_c, j) => (
            <TableCell key={j} className={rowH}>
              <span className="kw-bar" style={{ width: `${j === 0 ? 70 : 40 + ((i * 7 + j * 13) % 35)}%` }} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </TableBody>
  ) : rows.length === 0 ? (
    <TableBody>
      <TableRow className="fine:hover:bg-transparent">
        <TableCell colSpan={columns.length} className="h-auto p-0 whitespace-normal">
          {data.length === 0 && empty ? (
            <div className="py-3">{empty}</div>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-10 text-center text-body text-ink-muted">
              {globalFilter ? `No one and nothing matches “${globalFilter}”.` : "Nothing to show yet."}
              {globalFilter && (
                <Button variant="quiet" size="sm" onClick={() => setGlobalFilter("")}>
                  Clear filter
                </Button>
              )}
            </div>
          )}
        </TableCell>
      </TableRow>
    </TableBody>
  ) : (
    <TableBody ref={bodyRef}>
      {rows.map((row, i) => {
        const selected = selectedId !== undefined && selectedId !== null && row.id === selectedId;
        return (
          <TableRow
            key={row.id}
            data-row
            data-state={selected ? "selected" : undefined}
            onClick={interactive ? () => onRowClick!(row.original) : undefined}
            onFocus={interactive ? () => setFocusIndex(i) : undefined}
            tabIndex={interactive ? (focusIndex === i || (focusIndex === -1 && i === 0) ? 0 : -1) : undefined}
            className={cn(interactive && "cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", selected && "shadow-lift", rowClassName?.(row.original))}
          >
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} className={cn(rowH, cellText)}>
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        );
      })}
    </TableBody>
  );

  return (
    <div ref={containerRef} data-shortcut-scope={interactive ? "list" : undefined} className={cn("space-y-3", className)} onKeyDown={onKeyDown}>
      {chips && chips.length > 0 && <FilterChips chips={chips} label={`Filter ${caption}`} />}
      {(searchable || toolbar) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {searchable && (
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
              <Input
                ref={searchRef}
                data-shortcut-search
                value={globalFilter}
                onChange={(e) => {
                  setGlobalFilter(e.target.value);
                  table.setPageIndex(0);
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="pl-9"
                type="search"
              />
            </div>
          )}
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}

      {mobileCard && !loading && rows.length > 0 && (
        <ul className="flex flex-col gap-2 md:hidden">
          {rows.map((row) => (
            <li key={row.id} className="slab p-4">
              {mobileCard(row.original)}
            </li>
          ))}
        </ul>
      )}

      <div className={cn(mobileCard && !loading && rows.length > 0 && "hidden md:block", !flush && "slab overflow-clip")}>
        <div className={cn("overflow-x-auto", stickyHeader && "2xl:overflow-visible")}>
          <Table className={cn(!flush && "[&_th:first-child]:pl-5 [&_td:first-child]:pl-5 [&_th:last-child]:pr-5 [&_td:last-child]:pr-5", "[&_tbody_tr:last-child]:border-0")}>
            <caption className="sr-only">{caption}</caption>
            {head}
            {body}
          </Table>
        </div>
      </div>

      {!loading && pageCount > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-ui font-normal text-ink-muted">
          {pageCount > 1 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="tabular">
                {pageIndex * table.state.pagination.pageSize + 1}–{Math.min((pageIndex + 1) * table.state.pagination.pageSize, filteredCount)} of {filteredCount}
              </span>
              <Button variant="ghost" size="icon-sm" onClick={() => table.previousPage()} aria-disabled={!table.getCanPreviousPage() || undefined} aria-label="Previous page">
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="icon-sm" onClick={() => table.nextPage()} aria-disabled={!table.getCanNextPage() || undefined} aria-label="Next page">
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
