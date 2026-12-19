/**
 * The commercial-terms section, laid out ONCE (PROP-06, DOC-STYLE A3/C2). Pure and client-safe.
 *
 * `commercialParts()` turns a `CommercialSection` (built only by the pricing module) into an ordered list
 * of sub-sections with plain tables, paragraphs and lists. The PDF template, the DOCX renderer and the
 * share page each map these parts to their own markup, so the three copies always print the same
 * words in the same order.
 *
 * Placement: the section is the body's own numbered H1 "Commercial terms", inserted immediately BEFORE
 * the "Next steps" H1 of a proposal (`withCommercialSlot`), so the sections after it renumber exactly as
 * DOC-STYLE A3 requires. It is inserted only into priced copies (`manager`, `client_priced`); every
 * other copy never has the heading at all.
 */
import type { Block, HeadingBlock } from "@/modules/specs/model/blocks";
import { displayCalendarDate, formatCalendarDate } from "./dates";
import { formatMinor, type CommercialSection } from "./model";

// ------------------------------------------------------------------ units and cadences (shared with the pricing UI)

export const COMMERCIAL_UNITS = ["fixed", "per_month", "per_year", "per_platform", "per_branch", "per_location", "per_user", "per_incident", "per_hour"] as const;
export type CommercialUnit = (typeof COMMERCIAL_UNITS)[number];
export const COMMERCIAL_UNIT_LABEL: Record<CommercialUnit, string> = {
  fixed: "fixed",
  per_month: "per month",
  per_year: "per year",
  per_platform: "per platform",
  per_branch: "per branch",
  per_location: "per location",
  per_user: "per user",
  per_incident: "per incident",
  per_hour: "per hour",
};

export const CLIENT_COST_CADENCES = ["one_time", "monthly", "yearly", "usage"] as const;
export type ClientCostCadence = (typeof CLIENT_COST_CADENCES)[number];
export const CLIENT_COST_CADENCE_LABEL: Record<ClientCostCadence, string> = {
  one_time: "One time",
  monthly: "Monthly",
  yearly: "Yearly",
  usage: "Depends on use",
};

const unitLabel = (unit: string) => COMMERCIAL_UNIT_LABEL[unit as CommercialUnit] ?? unit.replace(/_/g, " ");
const cadenceLabel = (c: string) => CLIENT_COST_CADENCE_LABEL[c as ClientCostCadence] ?? c;

// ------------------------------------------------------------------ parts

export type CommercialBlock =
  | {
      type: "table";
      header: string[];
      rows: string[][];
      /** Columns printed right-aligned with tabular figures. */
      numeric: number[];
      /** The last row is a total (bold). */
      totalRow: boolean;
      /** Relative column widths (percent). */
      widths: number[];
    }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] };

export interface CommercialPart {
  /** Stable slug for anchors ("option-1", "payment-milestones"). */
  key: string;
  /** Sub-heading (H2) under "Commercial terms". */
  title: string;
  blocks: CommercialBlock[];
}

export const COMMERCIAL_HEADING = "Commercial terms";

function hours(hundredths: number): string {
  const v = hundredths / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
}

function percentOfBp(bp: number): string {
  const v = bp / 100;
  return Number.isInteger(v) ? `${v}%` : `${v.toFixed(2).replace(/0$/, "")}%`;
}

/** The commercial section's content, in print order. */
export function commercialParts(section: CommercialSection): CommercialPart[] {
  // Negative amounts (discounts) print with a true minus sign (U+2212), not a hyphen.
  const money = (minor: number) => formatMinor(minor, section.currency).replace(/^-/, "\u2212");
  const parts: CommercialPart[] = [];

  section.options.forEach((o, i) => {
    parts.push({
      key: `option-${i + 1}`,
      title: `${o.name}${o.recommended ? " (recommended)" : ""}`,
      blocks: [
        {
          type: "table",
          header: ["Item", `Amount (${section.currency})`],
          rows: [...o.lines.map((l) => [l.label, money(l.amountMinor)]), ["Total", money(o.totalMinor)]],
          numeric: [1],
          totalRow: true,
          widths: [72, 28],
        },
      ],
    });
  });

  if (section.milestones.length) {
    parts.push({
      key: "payment-milestones",
      title: "Payment milestones",
      blocks: [
        {
          type: "table",
          header: ["Milestone", "Trigger", "Share"],
          rows: section.milestones.map((m) => [m.label, m.trigger, `${m.percent}%`]),
          numeric: [2],
          totalRow: false,
          widths: [40, 44, 16],
        },
      ],
    });
  }

  const t = section.paymentTerms;
  if (t) {
    const items: string[] = [];
    if (t.paymentDueDays) items.push(`Each invoice is due within ${t.paymentDueDays} business ${t.paymentDueDays === 1 ? "day" : "days"} of issue.`);
    if (t.latePaymentSuspendDays) items.push(`If a payment is more than ${t.latePaymentSuspendDays} ${t.latePaymentSuspendDays === 1 ? "day" : "days"} late, work pauses until it is received, and the timeline moves by the same period.`);
    if (t.depositNonRefundable) items.push("The first payment is non-refundable once work has started.");
    if (t.delayPenaltyPerDayMinor) {
      items.push(
        `If we miss an agreed delivery date for reasons within our control, the price is reduced by ${money(t.delayPenaltyPerDayMinor)} for each day of delay${t.delayPenaltyCapBp ? `, up to ${percentOfBp(t.delayPenaltyCapBp)} of the option total` : ""}.`,
      );
    }
    if (items.length) parts.push({ key: "payment-terms", title: "Payment terms", blocks: [{ type: "list", items }] });
  }

  const addons = section.addons ?? [];
  if (addons.length) {
    const blocks: CommercialBlock[] = [
      { type: "paragraph", text: "These modules are not part of any option above. Each can be added later, on its own, without rework." },
      {
        type: "table",
        header: ["Add-on", "What it adds", `Price (${section.currency})`],
        rows: addons.map((a) => [a.label, a.description, a.unit && a.unit !== "fixed" ? `${money(a.amountMinor)} ${unitLabel(a.unit)}` : money(a.amountMinor)]),
        numeric: [2],
        totalRow: false,
        widths: [28, 46, 26],
      },
    ];
    const months = section.priceValidity?.addonValidityMonths;
    if (months) blocks.push({ type: "paragraph", text: `Add-on prices hold for ${months} ${months === 1 ? "month" : "months"} from the date of this proposal.` });
    parts.push({ key: "addons", title: "Optional add-ons", blocks });
  }

  const s = section.support;
  if (s && (s.freePeriodDays || s.freeFixHundredthHours || s.rates.length)) {
    const blocks: CommercialBlock[] = [];
    if (s.freePeriodDays) {
      blocks.push({
        type: "paragraph",
        text: `Support for ${s.freePeriodDays} ${s.freePeriodDays === 1 ? "day" : "days"} after go-live is included in every option${s.freeFixHundredthHours ? `. During that period, fixes that take less than ${hours(s.freeFixHundredthHours)} hours of work are made at no additional charge` : ""}.`,
      });
    } else if (s.freeFixHundredthHours) {
      blocks.push({ type: "paragraph", text: `Fixes that take less than ${hours(s.freeFixHundredthHours)} hours of work are made at no additional charge.` });
    }
    if (s.rates.length) {
      if (s.freePeriodDays) blocks.push({ type: "paragraph", text: "After the included period, support is charged at these rates:" });
      blocks.push({
        type: "table",
        header: ["Service", "Response", `Rate (${section.currency})`],
        rows: s.rates.map((r) => [r.service, r.response || "As agreed", r.amountMinor === null ? "Quoted per statement of work" : r.unit && r.unit !== "fixed" ? `${money(r.amountMinor)} ${unitLabel(r.unit)}` : money(r.amountMinor)]),
        numeric: [2],
        totalRow: false,
        widths: [40, 28, 32],
      });
    }
    parts.push({ key: "support", title: "Support and maintenance", blocks });
  }

  const inc = section.inclusions;
  if (inc && (inc.included.length || inc.excluded.length)) {
    const blocks: CommercialBlock[] = [];
    if (inc.included.length) {
      blocks.push({ type: "paragraph", text: "The price of every option includes:" });
      blocks.push({ type: "list", items: inc.included });
    }
    if (inc.excluded.length) {
      blocks.push({ type: "paragraph", text: "The price does not include:" });
      blocks.push({ type: "list", items: inc.excluded });
    }
    parts.push({ key: "inclusions", title: "What the price covers", blocks });
  }

  const costs = section.clientCosts ?? [];
  if (costs.length) {
    parts.push({
      key: "client-costs",
      title: "Costs you pay directly",
      blocks: [
        { type: "paragraph", text: "These are third-party services billed to you by their providers. They are not our fees and are estimates at today's published prices." },
        {
          type: "table",
          header: ["Item", "Typical cost", "How often"],
          rows: costs.map((c) => [
            c.item,
            c.amountMinor !== null ? `${money(c.amountMinor)}${c.costNote ? ` (${c.costNote})` : ""}` : c.costNote || "Varies",
            cadenceLabel(c.cadence),
          ]),
          // "Typical cost" is a money column: right-aligned with tabular figures (DOC-STYLE D6).
          numeric: [1],
          totalRow: false,
          widths: [46, 34, 20],
        },
      ],
    });
  }

  const validity = formatCalendarDate(section.priceValidity?.validUntil ?? null, "long") ?? displayCalendarDate(section.validUntil, "long");
  const closing: CommercialBlock[] = section.notes.filter((n) => n.trim()).map((n) => ({ type: "paragraph" as const, text: n }));
  if (validity) closing.push({ type: "paragraph", text: `These prices are valid until ${validity}.` });
  if (closing.length) parts.push({ key: "price-validity", title: "Price validity", blocks: closing });

  return parts;
}

/** Every string a commercial section prints, for canary self-checks and tests. */
export function commercialPlainText(section: CommercialSection): string {
  const out: string[] = [COMMERCIAL_HEADING];
  for (const p of commercialParts(section)) {
    out.push(p.title);
    for (const b of p.blocks) {
      if (b.type === "paragraph") out.push(b.text);
      else if (b.type === "list") out.push(...b.items);
      else out.push(b.header.join(" "), ...b.rows.map((r) => r.join(" ")));
    }
  }
  return out.join("\n");
}

// ------------------------------------------------------------------ placement (before "Next steps")

/** Synthetic heading id of the commercial section in a priced copy's body (never stored in a version). */
export const COMMERCIAL_BLOCK_ID = "kw-commercial-terms";
const NEXT_STEPS = /^next steps$/i;
const APPENDIX = /^(requirements by option|appendix\b)/i;

/**
 * Where the commercial section goes in a body (after frame sections and front matter are removed): just
 * before the "Next steps" H1; failing that, before the first appendix H1; failing that, at the end.
 */
export function commercialInsertIndex(blocks: readonly Block[]): number {
  const h1 = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.type === "heading" && b.level === 1) as { b: HeadingBlock; i: number }[];
  const next = h1.find(({ b }) => NEXT_STEPS.test(b.text.trim()));
  if (next) return next.i;
  const appendix = h1.find(({ b }) => APPENDIX.test(b.text.trim()));
  return appendix ? appendix.i : blocks.length;
}

/**
 * Insert the numbered "Commercial terms" H1 into a priced copy's body. With no section (every non-priced
 * copy) the blocks are returned unchanged, so the heading cannot exist there. Renderers print the section's
 * parts directly after the heading whose id is `COMMERCIAL_BLOCK_ID`.
 */
export function withCommercialSlot(blocks: readonly Block[], section: CommercialSection | null | undefined): Block[] {
  if (!section) return [...blocks];
  const at = commercialInsertIndex(blocks);
  const heading: Block = { id: COMMERCIAL_BLOCK_ID, parentId: null, visibility: "all", type: "heading", level: 1, text: COMMERCIAL_HEADING, role: "none", classification: null };
  return [...blocks.slice(0, at), heading, ...blocks.slice(at)];
}
