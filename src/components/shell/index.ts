/** NOTE: client components must import from the individual files (this barrel includes server-only modules). */
/** Shell component barrel. Prefer these over inventing new page furniture (contract §5, DIRECTION-V2, DESIGN.md §5). */
export { AppShell } from "./app-shell";
export { PageHeader, type Crumb } from "./page-header";
export { EmptyState } from "./empty-state";
export { ErrorState } from "./error-state";
export { DataTable, FilterChips, dataTableColumns, dataTableFeatures, type DataTableChip, type DataTableColumn, type DataTableProps, type DataTableDensity } from "./data-table";
export { StatCard, KpiTile, TrendChip, Sparkline, type StatTrend } from "./stat-card";
export { StatusScreen } from "./status-screen";
export { StatusBadge, toneForStatus, type StatusTone } from "./status-badge";
export { MoneyText } from "./money-text";
export { DateTimeText } from "./date-time-text";
export { UserAvatar, PresenceDot, initialsOf } from "./user-avatar";
export { ConfirmDialog } from "./confirm-dialog";
export { FileUpload } from "./file-upload";
export { Section } from "./section";
export { KeyValueGrid, type KeyValueItem } from "./key-value-grid";
export { AppLogo, MarkPiece, MarkAssembly, type MarkPieceName } from "./brand";
export { LiveClock, TwoClocks } from "./live-clock";
export { cityOf } from "./city";
export { Ledger, LedgerRow } from "./ledger";
export { StateGlyph, PresenceGlyph, TaskSquare, presenceShape } from "./glyphs";
export { PaperSheet, SheetBlock } from "./paper-sheet";
export { StickyActionBar } from "./sticky-action-bar";
export { WidgetFrame } from "./widget-frame";
export { useMobileNode, type MobileNode, type MobileFamily } from "./mobile-bar";
/* v3 primitives (DIRECTION-V3 §9). */
export { AREA_GLYPH, AREA_TILE, type AreaHue } from "./area";
export { AreaTile } from "./area-tile";
export { Banner } from "./banner";
export { CountBadge, NewDot, formatCount } from "./count-badge";
export { PermissionState } from "./permission-state";
export { ReceiptTrail, type Receipt, type ReceiptState } from "./receipt-trail";
export { RouteLine, type RouteStation, type RouteState } from "./route-line";
export { UnitBlocks } from "./unit-blocks";
