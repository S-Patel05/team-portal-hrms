/**
 * Branded notification emails (HTML + plain text). Pure string templates: no React, no I/O,
 * safe to import from the worker, scripts and tests.
 *
 * Design: light paper background, one white panel, ink text, and a single signal-orange
 * accent on the call to action (ink label on orange = 6.6:1). Email-safe font stacks lead with
 * the brand faces (Bricolage Grotesque for headings, Geist for text) for clients that have
 * them installed. Images: PNG logo only (Gmail does not render SVG), absolute URL.
 *
 * Privacy: salary/payroll emails never carry amounts. Their body copy is fixed here and any
 * amount-looking token in the title is removed before rendering.
 */
import { NOTIFICATION_CATEGORIES, type NotificationCategory } from "../notifications/definitions";
import { sanitizeHeaderText } from "./address";
import { APP_NAME } from "@/config/brand";
import { CURRENCY_CODE_SOURCE, CURRENCY_SYMBOL_SOURCE } from "@/platform/money/price-text";

export const BRAND = {
  ink: "#111214",
  paper: "#F2EEE6",
  panel: "#FFFFFF",
  rule: "#E4DED3",
  text: "#3B3A37",
  muted: "#5C5953",
  signal: "#FF5A1F",
  headingFont: "'Bricolage Grotesque', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  bodyFont: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif",
  /** The default product mark (square PNG, public/brand); the product name is set as text beside it. */
  logoPath: "/brand/logo-mark-light.png",
  /** Rendered mark size (source PNG is 1024×1024). */
  logoWidth: 26,
  logoHeight: 26,
} as const;

export interface NotificationEmailInput {
  type: string;
  category?: string | null;
  title: string;
  body?: string | null;
  href?: string | null;
  recipientName?: string | null;
  actorName?: string | null;
  /** Mandatory (security) notices cannot be muted; the footer says so. */
  mandatory?: boolean;
  /** Replaces the "why you got this" footer line. */
  footer?: string;
}

export interface RenderedEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
  /** Absolute URL the CTA points at. */
  url: string;
}

interface TemplateSpec {
  cta: string;
  /** Replaces the notification body (used where the body must not be trusted, e.g. payroll). */
  fixedBody?: string;
  /** Extra line under the CTA. */
  note?: string;
  /** Payroll-grade privacy: fixed body, amounts stripped from the title. */
  sensitive?: boolean;
}

const SALARY_PRIVACY = "For your privacy, salary amounts are never included in email. Sign in to see the details.";

/**
 * One entry per registered notification type. Anything missing falls back to its category,
 * then to the generic template. Keep CTA labels short verbs that name the destination.
 */
export const TEMPLATE_SPECS: Record<string, TemplateSpec> = {
  // Approvals kernel
  "approval.requested": { cta: "Review the request", note: "Decide in the portal so the decision and its audit trail are recorded." },
  "approval.decided": { cta: "See the decision" },
  "approval.delegated": { cta: "Open your approvals" },
  "leave.approval.reminder": { cta: "Review the request" },
  "leave.approval.escalated": { cta: "Review the request", note: "This request has waited longer than the approval policy allows." },
  // Account and security
  "system.notice": { cta: `Open ${APP_NAME}` },
  // Settings → Notifications "Send a test notification" (never emailed: email: false; listed for completeness).
  "notifications.test": { cta: "Open notification settings" },
  "system.access_changed": { cta: "Review your access", note: "If you did not expect this change, tell an admin." },
  "org.payout.changed": {
    cta: "Review payout details",
    sensitive: true,
    fixedBody: "Payout details on your profile were changed. Account numbers are never sent by email.",
    note: "If you did not make or request this change, tell an admin right away.",
  },
  "org.document.added": { cta: "Open the document" },
  // Org / assignments
  "org.checklist.assigned": { cta: "Open the checklist" },
  "org.checklist.reminder": { cta: "Open the checklist" },
  "org.checklist.completed": { cta: "Open the checklist" },
  "org.team.added": { cta: "Open the team" },
  // Launch: the invitation a Super Admin sends from /setup or the roster import.
  "org.welcome": { cta: `Sign in to ${APP_NAME}`, note: "Sign in with your Google account. No password is needed." },
  "project.member.added": { cta: "Open the project" },
  // Attendance corrections
  "attendance.clockout.reminder": { cta: "Clock out now" },
  "attendance.clockout.missing": { cta: "Fix your timesheet", note: "Corrections go to your manager for approval." },
  // Tasks
  "tasks.assigned": { cta: "Open the action item" },
  "tasks.status_changed": { cta: "Open the action item" },
  "tasks.commented": { cta: "Read the comment" },
  // Team chat
  "chat.mentioned": { cta: "Open the conversation", note: "Reply in the portal so everyone in the conversation sees it." },
  "chat.direct": { cta: "Open the conversation" },
  // Connected browsers (the Chrome extension)
  "device.connected": { cta: "See connected devices", note: "If you didn’t connect this browser, disconnect it there and tell an admin." },
  "device.disconnected_for_safety": { cta: "See connected devices", note: "Connect your browser again from the Chrome extension. Tell an admin if this keeps happening." },
  // EOD
  "eod.reminder": { cta: "Write today’s report", note: "It takes a couple of minutes: what you did, what’s next, anything blocking you." },
  "eod.commented": { cta: "Read the comment" },
  "eod.reviewed": { cta: "Open your report" },
  "eod.blocker_reported": { cta: "See the blocker" },
  "eod.blocker_resolved": { cta: "Open the report" },
  // Leave
  "leave.request.cancelled": { cta: "Open your leave" },
  "leave.balance.adjusted": { cta: "See your balance" },
  "leave.holiday.updated": { cta: "Open the leave calendar" },
  // Payroll: links only, never amounts
  "payroll.slip.ready": { cta: "Open your salary slip", sensitive: true, fixedBody: `Your salary slip is ready in the portal. ${SALARY_PRIVACY}` },
  "payroll.slip.revised": {
    cta: "Open the revised slip",
    sensitive: true,
    fixedBody: `A corrected salary slip replaces the earlier one; both stay in your salary history. ${SALARY_PRIVACY}`,
  },
  "payroll.run.approved": { cta: "Open the payroll run", sensitive: true, fixedBody: "A payroll run was approved and is ready to fund. Details are in the portal." },
  "payroll.run.reconciled": { cta: "Open the payroll run", sensitive: true, fixedBody: "A payroll run was reconciled and is ready to publish. Details are in the portal." },
  "payroll.discrepancy.raised": { cta: "Review the report", sensitive: true, fixedBody: "An employee reported a problem with a salary transfer. Details are in the portal." },
  "payroll.discrepancy.resolved": { cta: "Read the reply", sensitive: true, fixedBody: "Payroll replied to the transfer problem you reported. Details are in the portal." },
  "payroll.disbursement.acknowledged": { cta: "Open the payroll run", sensitive: true, fixedBody: "An employee confirmed they received their transfer." },
  // Finance
  "finance.recurring.generated": { cta: "Review the expenses", sensitive: true, fixedBody: "Recurring expenses were recorded for this period. Amounts are in the portal." },
  "finance.retainer.invoiced": { cta: "Open invoices", sensitive: true, fixedBody: "Retainer invoices were created for the new period. Amounts are in the portal." },
  "finance.retainer.renewal": { cta: "Open retainers", sensitive: true, fixedBody: "A client retainer is reaching its end date. Details are in the portal." },
  "finance.invoice.overdue": { cta: "Open the invoice", sensitive: true, fixedBody: "A client invoice is past its due date. Details are in the portal." },
  // Specs, reviews and change requests
  "specs.comment.new": { cta: "Read the comment" },
  "specs.comment.reply": { cta: "Reply in the thread" },
  "specs.baseline.created": { cta: "Open the specification" },
  "specs.cr.raised": { cta: "Review the change request" },
  // Engine / AI
  "engine.run.succeeded": { cta: "Open the run" },
  "engine.run.failed": { cta: "See what failed" },
  "engine.run.budget_stopped": { cta: "Review the run" },
  "ai.budget.warning": { cta: "Review AI spend" },
  "ai.key.check_failed": { cta: "Check provider keys" },
  "ai.credential.attention": { cta: "Check the credential chain", note: "The engine skips this key and uses the next one in the chain until it is replaced or passes a test." },
  "ai.price.unknown": { cta: "Add the model’s price" },
  // Proposals (prices are never emailed; pricing lives only in the pricing store)
  "proposals.review.cancelled": { cta: "Open your approvals" },
  // Exports, share links and demos
  "exports.ready": { cta: "Download the export" },
  "exports.failed": { cta: "See what failed", note: "Nothing was shared. Fix the problem in the portal and export again." },
  "exports.canary_review": { cta: "Review the document", note: "No copy was made. The person who asked for it was told only that a manager will review the document." },
  "share.acknowledged": { cta: "See the acknowledgement" },
  "share.first_view": { cta: "Open the share link" },
  "demos.ready": { cta: "Open the demo" },
  "demos.failed": { cta: "See what failed" },
  // My space reminders are never emailed (not actionable); if one ever were, its private words stay out.
  "myspace.reminder": { cta: "Open My space", sensitive: true, fixedBody: "You have a reminder in My space. Open the portal to see it." },
};

const CATEGORY_SPECS: Partial<Record<NotificationCategory, TemplateSpec>> = {
  approvals: { cta: "Review in the portal" },
  assignments: { cta: "Open the assignment" },
  mentions: { cta: "Read the conversation" },
  attendance: { cta: "Open attendance" },
  leave: { cta: "Open leave" },
  eod: { cta: "Open end-of-day reports" },
  payroll: { cta: "Open in the portal", sensitive: true, fixedBody: `There is a salary or payroll update for you. ${SALARY_PRIVACY}` },
  finance: { cta: "Open finance", sensitive: true, fixedBody: "There is a finance update for you. Amounts are in the portal." },
  engine: { cta: "Open the project" },
  system: { cta: `Open ${APP_NAME}` },
};

const GENERIC: TemplateSpec = { cta: `Open in ${APP_NAME}` };

export function templateFor(type: string, category?: string | null): TemplateSpec & { source: "type" | "category" | "generic" } {
  const byType = TEMPLATE_SPECS[type];
  if (byType) return { ...byType, source: "type" };
  const byCategory = category ? CATEGORY_SPECS[category as NotificationCategory] : undefined;
  if (byCategory) return { ...byCategory, source: "category" };
  return { ...GENERIC, source: "generic" };
}

/**
 * Remove amount-looking tokens: currency codes/symbols next to numbers and grouped or
 * decimal numbers. Years and day numbers survive ("November 2026", "24").
 */
export function stripAmounts(text: string): string {
  return text
    .replace(new RegExp(`(?:${CURRENCY_CODE_SOURCE}|${CURRENCY_SYMBOL_SOURCE})\\s?-?\\d[\\d,.\\s]*(?:[kKmM]\\b)?`, "g"), "")
    .replace(new RegExp(`-?\\d[\\d,.]*\\s?(?:${CURRENCY_CODE_SOURCE}|${CURRENCY_SYMBOL_SOURCE})`, "g"), "")
    .replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, "")
    .replace(/\b\d+\.\d{2}\b/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Resolve a notification href against APP_URL; refuses other origins and non-http(s) schemes. */
export function resolvePortalUrl(href: string | null | undefined, appUrl: string): string {
  const base = new URL(appUrl);
  if (!href) return base.toString();
  try {
    const u = new URL(href, base);
    if (u.origin !== base.origin || !/^https?:$/.test(u.protocol)) return base.toString();
    return u.toString();
  } catch {
    return base.toString();
  }
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function categoryLabel(category: string | null | undefined): string | null {
  if (!category) return null;
  return (NOTIFICATION_CATEGORIES as Record<string, { label: string }>)[category]?.label ?? null;
}

interface LayoutInput {
  appUrl: string;
  title: string;
  meta: string | null;
  greeting: string | null;
  bodyParagraphs: string[];
  cta: string;
  url: string;
  note: string | null;
  preheader: string;
  footer: string;
}

/** Shared table-based layout (Outlook/Gmail safe, inline styles, 600px max). */
export function renderLayout(l: LayoutInput): string {
  const logo = new URL(BRAND.logoPath, l.appUrl).toString();
  const prefs = new URL("/notifications?tab=preferences", l.appUrl).toString();
  const p = (html: string, extra = "") =>
    `<p style="margin:0 0 16px;font-family:${BRAND.bodyFont};font-size:16px;line-height:1.6;color:${BRAND.text};${extra}">${html}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(l.title)}</title>
<style>
  :root { color-scheme: light only; }
  a { color: ${BRAND.ink}; }
  @media (max-width: 620px) { .kw-pad { padding-left: 24px !important; padding-right: 24px !important; } .kw-h1 { font-size: 22px !important; } }
</style>
</head>
<body style="margin:0;padding:0;background:${BRAND.paper};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(l.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BRAND.paper};">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
    <tr><td class="kw-pad" style="padding:0 40px 20px;">
      <a href="${esc(new URL("/", l.appUrl).toString())}" style="text-decoration:none;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="vertical-align:middle;padding-right:10px;"><img src="${esc(logo)}" width="${BRAND.logoWidth}" height="${BRAND.logoHeight}" alt="" style="display:block;border:0;outline:none;height:${BRAND.logoHeight}px;width:${BRAND.logoWidth}px;"></td><td style="vertical-align:middle;font-family:${BRAND.headingFont};font-size:18px;line-height:1;font-weight:700;letter-spacing:-0.01em;color:${BRAND.ink};">${esc(APP_NAME)}</td></tr></table></a>
    </td></tr>
    <tr><td style="background:${BRAND.panel};border:1px solid ${BRAND.rule};border-radius:12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td class="kw-pad" style="padding:36px 40px 8px;">
          <h1 class="kw-h1" style="margin:0;font-family:${BRAND.headingFont};font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.01em;color:${BRAND.ink};">${esc(l.title)}</h1>
          ${l.meta ? `<p style="margin:8px 0 0;font-family:${BRAND.bodyFont};font-size:13px;line-height:1.5;color:${BRAND.muted};">${esc(l.meta)}</p>` : ""}
        </td></tr>
        <tr><td class="kw-pad" style="padding:20px 40px 4px;">
          ${l.greeting ? p(esc(l.greeting)) : ""}
          ${l.bodyParagraphs.map((b) => p(esc(b).replace(/\n/g, "<br>"))).join("\n          ")}
        </td></tr>
        <tr><td class="kw-pad" style="padding:8px 40px 32px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td align="center" bgcolor="${BRAND.signal}" style="border-radius:8px;background:${BRAND.signal};">
              <a href="${esc(l.url)}" target="_blank" style="display:inline-block;padding:13px 22px;font-family:${BRAND.bodyFont};font-size:15px;line-height:1.2;font-weight:700;color:${BRAND.ink};text-decoration:none;border-radius:8px;">${esc(l.cta)}</a>
            </td>
          </tr></table>
          ${l.note ? `<p style="margin:20px 0 0;font-family:${BRAND.bodyFont};font-size:14px;line-height:1.55;color:${BRAND.text};">${esc(l.note)}</p>` : ""}
          <p style="margin:20px 0 0;font-family:${BRAND.bodyFont};font-size:12px;line-height:1.5;color:${BRAND.muted};word-break:break-all;">Button not working? Paste this link into your browser:<br><a href="${esc(l.url)}" style="color:${BRAND.muted};">${esc(l.url)}</a></p>
        </td></tr>
      </table>
    </td></tr>
    <tr><td class="kw-pad" style="padding:20px 40px 0;font-family:${BRAND.bodyFont};font-size:12px;line-height:1.6;color:${BRAND.muted};">
      ${esc(l.footer)} <a href="${esc(prefs)}" style="color:${BRAND.muted};">Notification settings</a><br>
      ${esc(APP_NAME)}
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

/** Render one notification as a complete email (subject, preheader, HTML and text parts). */
export function renderNotificationEmail(input: NotificationEmailInput, opts: { appUrl: string }): RenderedEmail {
  const spec = templateFor(input.type, input.category);
  const rawTitle = spec.sensitive ? stripAmounts(input.title) : input.title;
  const title = sanitizeHeaderText(rawTitle, 180) || "You have a new notification";
  const subject = title;
  const bodyText = spec.fixedBody ?? (input.body?.trim() || "");
  const bodyParagraphs = bodyText ? paragraphs(bodyText) : [];
  const url = resolvePortalUrl(input.href, opts.appUrl);
  const label = categoryLabel(input.category);
  const actor = input.actorName ? sanitizeHeaderText(input.actorName, 80) : null;
  const meta = [label, actor ? `from ${actor}` : null].filter(Boolean).join(" · ") || null;
  const first = input.recipientName ? sanitizeHeaderText(input.recipientName, 60).split(" ")[0] : null;
  const greeting = first ? `Hi ${first},` : null;
  const preheader = sanitizeHeaderText(bodyParagraphs[0] ?? spec.cta, 140);
  const footer = input.footer
    ? input.footer
    : input.mandatory
    ? "This is an account or security notice, so it can’t be turned off."
    : `You get this email because ${label ? `“${label}” emails are` : "this email type is"} on for your account.`;
  const note = spec.note ?? null;

  const html = renderLayout({ appUrl: opts.appUrl, title, meta, greeting, bodyParagraphs, cta: spec.cta, url, note, preheader, footer });
  const text = [
    title,
    meta ?? "",
    "",
    ...(greeting ? [greeting, ""] : []),
    ...bodyParagraphs.flatMap((b) => [b, ""]),
    `${spec.cta}: ${url}`,
    note ? `\n${note}` : "",
    "",
    "—",
    `${footer} Notification settings: ${new URL("/notifications?tab=preferences", opts.appUrl).toString()}`,
    APP_NAME,
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { subject, preheader, html, text, url };
}

/** The admin "Send test email" message. */
export function renderTestEmail(opts: { appUrl: string; recipientName?: string | null; driver: string; from: string }): RenderedEmail {
  return renderNotificationEmail(
    {
      type: "system.email_test",
      category: "system",
      title: `${APP_NAME} email is working`,
      body: `This test was sent from the Email card in Company settings. If you can read it, outgoing email is set up correctly.\n\nDriver: ${opts.driver}. Sender: ${opts.from}.`,
      href: "/settings",
      recipientName: opts.recipientName,
      footer: "You get this email because you asked for a test from Company settings.",
    },
    { appUrl: opts.appUrl },
  );
}
