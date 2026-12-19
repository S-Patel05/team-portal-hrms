---
name: Team Portal
description: Design system "Clear by default". Light product UI for people who use the portal all day; readability first, colour carries meaning, standard product patterns.
version: 2
authority: this file, with values from src/app/globals.css and src/app/tokens.css
colors:
  light:
    canvas: "#F7F7F8"
    card: "#FFFFFF"
    subtle-fill: "#F3F4F6"
    text: "#111827"
    text-secondary: "#444C5A"
    text-subtle: "#5D6675"
    border: "#E5E7EB"
    border-strong: "#D1D5DB"
    control-border: "#7D8594"
    primary: "#C2410C"
    primary-hover: "#9A3412"
    on-primary: "#FFFFFF"
    brand-text: "#B93A0A"
    brand-tint: "#FFF1E8"
    success: { text: "#067647", tint: "#ECFDF3", dot: "#0A9B5A" }
    warning: { text: "#92400E", tint: "#FEF3C7", dot: "#DC6803" }
    danger: { text: "#B42318", tint: "#FEF3F2", dot: "#F04438" }
    info: { text: "#175CD3", tint: "#EFF8FF", dot: "#2E90FA" }
    ai: { text: "#6941C6", tint: "#F4F3FF" }
    neutral: { text: "#344054", tint: "#F2F4F7" }
  dark:
    canvas: "#0E1014"
    card: "#16191F"
    subtle-fill: "#1E222A"
    popover: "#1B1F26"
    text: "#F3F4F6"
    text-secondary: "#B8BFCA"
    text-subtle: "#9AA3B0"
    border: "#2B313B"
    border-strong: "#3B4350"
    control-border: "#7A8391"
    primary: "#F97316"
    on-primary: "#1A0A02"
    brand-text: "#FB8A4A"
    brand-tint: "#2A1A10"
    success: { text: "#6EE7A8", tint: "#11261B", dot: "#32D583" }
    warning: { text: "#FCD34D", tint: "#2A2110", dot: "#FDB022" }
    danger: { text: "#FCA5A5", tint: "#2D1515", dot: "#F97066" }
    info: { text: "#93C5FD", tint: "#13213A", dot: "#53B1FD" }
    ai: { text: "#C4B5FD", tint: "#221A3A" }
    neutral: { text: "#D1D5DB", tint: "#252A33" }
  chart:
    light: ["#2A78D6", "#EB6834", "#1BAF7A", "#6250D6", "#EDA100"]
    dark: ["#3987E5", "#D95926", "#199E70", "#9085E9", "#C98500"]
typography:
  family: "Geist (all UI text); Bricolage Grotesque only for the sign-in hero line"
  page-title: { size: "24px", weight: 600, lineHeight: 1.25, tracking: "-0.015em" }
  head: { size: "20px", weight: 600, lineHeight: 1.3 }
  section-title: { size: "16px", weight: 600, lineHeight: 1.4 }
  body: { size: "15px", weight: 400, lineHeight: 1.5 }
  ui: { size: "14px", weight: 500, lineHeight: 1.43 }
  table-cell: { size: "14px", weight: 400 }
  label: { size: "13px", weight: 600 }
  small: { size: "13px", weight: 500, note: "13px is the floor for all text; --text-2xs = 13px" }
  figure: { size: "32px", weight: 600, numerals: tabular }
radius: { checkbox-keycap: "4px", control: "8px", card-dialog: "12px", sheet-top: "16px" }
spacing: "8px grid (4px half-steps inside controls)"
---

# Team Portal · Design system "Clear by default"

The portal is a product people use all day, so it is built for readability first, to the standard of mature product UIs: a light canvas, white cards, near-black text, one brand colour for actions, and colour-coded statuses that always carry an icon and a word. An earlier dark, low-contrast direction was retired because people found it hard to read.

Source of truth for values: `src/app/globals.css` (tokens) → this file (decisions and measurements) → `tests/unit/token-contrast.test.ts` (asserts the floors below on every build).

## 1. Principles

1. **Readable first.** Primary text ≥ 12:1, secondary ≥ 7:1, placeholder and captions ≥ 4.5:1, on every surface, in both themes (measured in §7).
2. **Light by default.** `next-themes` `defaultTheme="light"`, storage key `kw-theme-v2` as the no-flash cache. The choice (Light · Dark · Match system, from the top-bar theme menu or Profile → Appearance) is saved per person in `ui_preferences` and applied on every device they sign in on (`ThemePreferenceProvider`, `src/components/shell/theme-preference.tsx`). Dark and "Match system" meet the same floors.
3. **Colour means something, always the same thing.** Brand orange = primary action, active navigation, links. Green = done / approved / present. Amber = pending / late / warning. Red = rejected / overdue / error. Blue = info / in progress. Purple = AI / engine. Grey = draft / inactive. A status is never colour alone: it is a tinted pill with an icon **and** a word.
4. **Standard patterns.** Sidebar + top bar + page header + cards + tables + tabs. A new employee should understand any screen in five seconds.
5. **Motion explains, never decorates.** 150–250ms ease-out for hover / press / expand; 200–300ms for dialogs and drawers; content fades up 6px once on arrival; presence pulses only while live; `prefers-reduced-motion` turns movement into fades.

## 2. Colour roles

| Role | Token | Light | Dark | Used for |
|---|---|---|---|---|
| Canvas | `--ground` / `--background` | #F7F7F8 | #0E1014 | Page background behind cards |
| Card | `--slab` / `--card` | #FFFFFF | #16191F | Cards, tables, sidebar, top bar |
| Subtle fill | `--slab-2` / `--muted` | #F3F4F6 | #1E222A | Table header, segmented track, hover, avatar placeholder |
| Popover | `--popover` | #FFFFFF | #1B1F26 | Menus, dialogs, sheets, toasts |
| Text | `--ink` | #111827 | #F3F4F6 | Headings, body, figures |
| Secondary text | `--ink-muted` | #444C5A | #B8BFCA | Descriptions, labels, column heads |
| Subtle text | `--ink-subtle` | #5D6675 | #9AA3B0 | Placeholders, captions, inactive icons |
| Border | `--line` / `--border` | #E5E7EB | #2B313B | Card borders, row dividers |
| Strong border | `--line-strong` | #D1D5DB | #3B4350 | Secondary buttons, dashed empty cards |
| Control border | `--control-line` / `--input` | #7D8594 | #7A8391 | Inputs, selects, checkboxes (WCAG 1.4.11) |
| Primary | `--signal` / `--primary` | #C2410C | #F97316 | Primary buttons, active tab bar, badges on nav |
| Brand text | `--signal-text` | #B93A0A | #FB8A4A | Links, "View all", active tab label |
| Brand tint | `--signal-soft` / `--sidebar-accent` | #FFF1E8 | #2A1A10 | Active nav item, selected row, active filter chip |

**Why orange #C2410C and not #E8590C.** A brighter orange such as #E8590C measures 3.6:1 with white text, which fails AA for button labels. #C2410C (the same hue, one step deeper) measures 5.18:1, so the brand stays orange and every primary button passes. Dark mode uses #F97316 with near-black text (6.88:1).

## 3. Type

Geist everywhere in the product (body 15px / 1.5, table cells 14px, UI text 14px medium, labels 13px semibold, page titles 24px semibold, section titles 16px semibold, figures 32px semibold). Bricolage Grotesque only for the brand line on the sign-in panel (`.font-brand`). All times, money, counts and durations use tabular numerals (`table`, `time`, `[data-figure]`, `.tabular`). **13px is the floor for any text** (`--text-2xs` and `--text-micro` are both 13px; badges, sidebar group labels and the clock pill use them). **Never put an opacity modifier on a text token** (`text-ink-muted/70` composited to 3.87:1); use `text-ink-subtle` (5.8:1 light, 6.9:1 dark) for the quietest readable text. Inputs, textareas and selects are 16px on touch devices and below 768px (unlayered rule at the end of `globals.css`) so iOS never zooms on focus. The v1 class names (`kw-display`, `kw-head`, `kw-sub`, `kw-figure`, `kw-standfirst`) remain and now map to the v2 scale, so every module picked up the new type without edits.

## 4. Layout and structure

- **Sidebar** (`AppSidebar`): 248px white, grouped under plain section labels (12px semibold, secondary), icon + label rows at 36px (44px on touch), active row = brand tint with brand icon and semibold label, a count pill on Approvals in brand orange. Collapses to a 60px icon rail with tooltips (button at the bottom, or ⌘/Ctrl+B); a drawer below 1024px.
- **Top bar** (`TopBar`, 60px, white, 1px bottom border): breadcrumb (≥1280px only; the page H1 carries the location below that) · search / command field (⌘K, never narrower than 176px so the words stay visible at 1024px) · clocks for the organisation's primary and second time zone (≥1280px) · module slots (status chip, Clock in) · **chat slot** (`chat` prop on `AppShell` → `TopBar`, rendered in `data-slot="topbar-chat"`, for `ChatButton` from `src/modules/chat`) · notifications bell (red count badge) · theme menu (≥768px; on phones use Profile → Appearance) · account menu (Profile, Notification settings, Keyboard shortcuts, Sign out). On phones the attendance button keeps its word ("Clock in"), never icon-only.
- **Sidebar footer**: avatar, name, role and city only. Working status is shown in exactly one place, the top-bar clock control (Not clocked in · Working · On break), so there is no second vocabulary ("Available", "Offline") beside it.
- **Phone bottom bar** (`MobileBar`, 60px + safe area): the same five cells on every route so daily actions never move: Today · EOD · **Clock in / Clock out** (raised 48px brand button with its word under it) · Leave · Chat (live unread badge). Without EOD or leave permission the cell falls back to Action items or Me; without attendance the centre opens the command bar. Notifications stay in the phone top bar. A screen's own primary action (`useMobileNode` without `slot`) is a full-width sticky action bar above the bottom bar, never a replacement cell. Cells are shown only when the exact nav item they point at is allowed (no prefix matching, so employees never see links that 403).
- **Page header** (`PageHeader`): optional breadcrumbs, 24px title, one-line description in secondary text, a facts line (date, counts, clocks), primary action on the right. No eyebrow labels above titles.
- **Cards** (`Section`, `WidgetFrame`, `.slab`): white, 1px border, 12px radius, soft two-layer shadow; head with a 16px title, an optional count pill and one-line description, actions right, ruled off from the body. Never a card inside a card.
- **Content width** max 1440px, gutters 32px desktop / 16px phone, 8px spacing grid.

## 5. Components

| Component | Spec |
|---|---|
| Button | `node` / `default` / `primary` = solid brand; `outline` = white with strong border and xs shadow (secondary); `secondary` = grey fill; `ghost` = chrome on hover; `quiet` = compact text action; `destructive` = solid red #B42318 (6.57:1); `link` = brand text. Heights 36 / 32 / 24 / 44 (touch). Press scales to .98 in 120ms. |
| Input, textarea, select | White fill, 1px control border (≥3:1), 8px radius, xs shadow; focus = brand border + 2px brand ring with 2px offset; error = red border, message under the field. |
| Checkbox, radio, switch | Control border at rest; brand fill when on; 24px+ hit area via `after:` inset. |
| Tabs | `default` = segmented control (grey track, white thumb); `line` = sub-view tabs with 2px brand bar and brand label. Dashboard views use the segmented style. |
| StatusBadge | Tinted pill, 24px, icon + word, 13px medium; tones `success · warning · danger · info · ai · neutral · muted · signal`. `toneForStatus()` maps workflow words to tones (approved → success, pending/late → warning, rejected/overdue → danger, in_review/in_progress → info, draft → neutral, archived → muted). |
| Badge | 22px rounded tag for facts; tinted variants `success · warning · info · ai · destructive · secondary · default (brand)` plus `outline`. |
| DataTable | 44px rows (48px `ledger` density), 14px cells, 13px semibold heads on a grey header, hover tint, selected row in brand tint with a 3px brand edge, filter chips with counts (`chips` prop / `FilterChips`), a card per row on phones (`mobileCard`), J/K/↵// keyboard model kept; the keys are listed in the global **Keyboard shortcuts** dialog (`?` or account menu, `shortcuts-dialog.tsx`), never as a hint row under the table. Wide tables scroll horizontally instead of clipping. |
| StatCard | `variant="row"` (default, list row inside a card) or `variant="tile"` / `KpiTile`: label with icon, 32px figure, delta chip (green good / red bad / grey neutral, arrow + words), optional sparkline (chart-1, or green/red when the trend has a verdict). |
| EmptyState | Dashed card, icon in a soft circle, heading that says what will appear, one sentence, one action. |
| ErrorState | Red-tinted card, alert icon, heading naming the problem, what still works, Try again + an alternative. `inline` for rows. |
| StatusScreen | Full-screen or in-shell status card for 403, 404, crash and denied sign-in: icon in a tinted circle, title, sentence, actions. |
| Toasts | Popover-coloured card, coloured outcome icon (green / red / amber / blue), 4s, max three, optional Undo action. |
| Tooltip | Near-black chip with white text (inverted in dark). |
| Avatar | Initials on one of six stable tints per person (≥5.3:1), presence dot bottom-right on a card-coloured ring. |
| Skeleton | Grey bars shaped like the content with a soft shimmer; a steady bar under reduced motion. |
| Legacy parts kept compiling | `Ledger`/`LedgerRow` (list rows in cards), `PaperSheet` (now a white document card that follows the theme), `StateGlyph`/`PresenceGlyph` (coloured status dots with shape), `TaskSquare` (blue half / green tick / red slash), `MarkPiece` (brand mark pieces: only in the client-facing document reader and brand pages, never as section markers in the product; classifications use `ClassificationBadge` = coloured `StatusBadge`), `WidgetFrame` (card with a brand "View all" link). |

## 6. Dashboards

Order on every view: **Needs your attention** (one card per thing waiting: tinted icon, label, one fact, count, the verb in brand text; an all-clear card when nothing waits) → **view switcher** → **KPI tiles** (`KpiRow`, 2–4 tiles from existing authorized service reads: My day = worked today, open items, blocked, unread; Team = working now, out this week, open blockers, approvals; Finance = payroll with six-month sparkline, expenses with delta + sparkline, expenses to approve; Pipeline = specs, in review, open questions, AI spend; Company = active people, signed in this week, refused access, AI spend) → **charts and lists** (module widgets in two columns). Charts use the validated categorical palette below with a table view ("Show as a table") and direct labels; the single-series cost chart uses chart-1 blue.

Chart palette (dataviz validator, adjacent CVD ΔE ≥ 9.2 light / 9.4 dark): light #2A78D6 · #EB6834 · #1BAF7A · #6250D6 · #EDA100 on white (slots 3 and 5 sit under 3:1, so charts that use them must show direct labels or the table); dark #3987E5 · #D95926 · #199E70 · #9085E9 · #C98500 (all ≥ 4.5:1 on #16191F).

## 7. Contrast, measured

Every themed pair below is computed from the literal hex values in `src/app/globals.css` (WCAG 2.x relative luminance). Text floors: primary 12:1, secondary 7:1, everything else 4.5:1. Non-text floors (control boundaries, focus ring, status dots, primary fill): 3:1. All pairs pass; the floors are asserted in `tests/unit/token-contrast.test.ts`.

### Text

| Role | Pair | Light (fg / bg) | Light ratio | Dark (fg / bg) | Dark ratio | Floor | Result |
|---|---|---|---|---|---|---|---|
| Primary text | `--ink` on `--ground` | #111827 / #f7f7f8 | **16.57** | #f3f4f6 / #0e1014 | **17.30** | 12 | pass |
| Primary text | `--ink` on `--slab` | #111827 / #ffffff | **17.74** | #f3f4f6 / #16191f | **16.00** | 12 | pass |
| Primary text | `--ink` on `--slab-2` | #111827 / #f3f4f6 | **16.12** | #f3f4f6 / #1e222a | **14.48** | 12 | pass |
| Primary text | `--ink` on `--popover` | #111827 / #ffffff | **17.74** | #f3f4f6 / #1b1f26 | **15.02** | 12 | pass |
| Secondary text | `--ink-muted` on `--ground` | #444c5a / #f7f7f8 | **8.08** | #b8bfca / #0e1014 | **10.29** | 7 | pass |
| Secondary text | `--ink-muted` on `--slab` | #444c5a / #ffffff | **8.65** | #b8bfca / #16191f | **9.51** | 7 | pass |
| Secondary text | `--ink-muted` on `--slab-2` | #444c5a / #f3f4f6 | **7.86** | #b8bfca / #1e222a | **8.61** | 7 | pass |
| Secondary text | `--ink-muted` on `--popover` | #444c5a / #ffffff | **8.65** | #b8bfca / #1b1f26 | **8.93** | 7 | pass |
| Placeholder, captions | `--ink-subtle` on `--ground` | #5d6675 / #f7f7f8 | **5.41** | #9aa3b0 / #0e1014 | **7.47** | 4.5 | pass |
| Placeholder, captions | `--ink-subtle` on `--slab` | #5d6675 / #ffffff | **5.80** | #9aa3b0 / #16191f | **6.91** | 4.5 | pass |
| Placeholder, captions | `--ink-subtle` on `--slab-2` | #5d6675 / #f3f4f6 | **5.27** | #9aa3b0 / #1e222a | **6.25** | 4.5 | pass |
| Placeholder, captions | `--ink-subtle` on `--popover` | #5d6675 / #ffffff | **5.80** | #9aa3b0 / #1b1f26 | **6.49** | 4.5 | pass |
| Primary button label | `--signal-foreground` on `--signal` | #ffffff / #c2410c | **5.18** | #1a0a02 / #f97316 | **6.88** | 4.5 | pass |
| Brand links, active tab | `--signal-text` on `--slab` | #b93a0a / #ffffff | **5.72** | #fb8a4a / #16191f | **7.41** | 4.5 | pass |
| Brand links, active tab | `--signal-text` on `--ground` | #b93a0a / #f7f7f8 | **5.34** | #fb8a4a / #0e1014 | **8.01** | 4.5 | pass |
| Brand links, active tab | `--signal-text` on `--signal-soft` | #b93a0a / #fff1e8 | **5.17** | #fb8a4a / #2a1a10 | **7.05** | 4.5 | pass |
| Active nav item | `--sidebar-accent-foreground` on `--sidebar-accent` | #9a3412 / #fff1e8 | **6.61** | #fdba8c / #2a1a10 | **10.03** | 4.5 | pass |
| Success badge | `--ok` on `--ok-soft` | #067647 / #ecfdf3 | **5.40** | #6ee7a8 / #11261b | **10.37** | 4.5 | pass |
| Success badge | `--ok` on `--slab` | #067647 / #ffffff | **5.69** | #6ee7a8 / #16191f | **11.45** | 4.5 | pass |
| Warning badge | `--warn` on `--warn-soft` | #92400e / #fef3c7 | **6.37** | #fcd34d / #2a2110 | **11.00** | 4.5 | pass |
| Warning badge | `--warn` on `--slab` | #92400e / #ffffff | **7.09** | #fcd34d / #16191f | **12.21** | 4.5 | pass |
| Danger badge, errors | `--bad` on `--bad-soft` | #b42318 / #fef3f2 | **6.05** | #fca5a5 / #2d1515 | **9.00** | 4.5 | pass |
| Danger badge, errors | `--bad` on `--slab` | #b42318 / #ffffff | **6.57** | #fca5a5 / #16191f | **9.27** | 4.5 | pass |
| Info / in progress badge | `--info-ink` on `--info-soft` | #175cd3 / #eff8ff | **5.57** | #93c5fd / #13213a | **8.91** | 4.5 | pass |
| Info / in progress badge | `--info-ink` on `--slab` | #175cd3 / #ffffff | **5.99** | #93c5fd / #16191f | **9.76** | 4.5 | pass |
| AI / engine badge | `--ai` on `--ai-soft` | #6941c6 / #f4f3ff | **6.02** | #c4b5fd / #221a3a | **8.91** | 4.5 | pass |
| AI / engine badge | `--ai` on `--slab` | #6941c6 / #ffffff | **6.62** | #c4b5fd / #16191f | **9.54** | 4.5 | pass |
| Draft / inactive badge | `--neutral-text` on `--neutral-soft` | #344054 / #f2f4f7 | **9.49** | #d1d5db / #252a33 | **9.78** | 4.5 | pass |
| Muted badge | `--ink-muted` on `--neutral-soft` | #444c5a / #f2f4f7 | **7.85** | #b8bfca / #252a33 | **7.78** | 4.5 | pass |

### Non-text

| Role | Pair | Light (fg / bg) | Light ratio | Dark (fg / bg) | Dark ratio | Floor | Result |
|---|---|---|---|---|---|---|---|
| Form-control boundary (1.4.11) | `--control-line` on `--slab` | #7d8594 / #ffffff | **3.71** | #7a8391 / #16191f | **4.60** | 3 | pass |
| Form-control boundary (1.4.11) | `--control-line` on `--ground` | #7d8594 / #f7f7f8 | **3.47** | #7a8391 / #0e1014 | **4.97** | 3 | pass |
| Form-control boundary (1.4.11) | `--control-line` on `--slab-2` | #7d8594 / #f3f4f6 | **3.37** | #7a8391 / #1e222a | **4.16** | 3 | pass |
| Focus ring (2.4.13) | `--ring` on `--slab` | #c2410c / #ffffff | **5.18** | #fb8a4a / #16191f | **7.41** | 3 | pass |
| Focus ring (2.4.13) | `--ring` on `--ground` | #c2410c / #f7f7f8 | **4.84** | #fb8a4a / #0e1014 | **8.01** | 3 | pass |
| Primary button fill | `--signal` on `--slab` | #c2410c / #ffffff | **5.18** | #f97316 / #16191f | **6.28** | 3 | pass |
| Primary button fill | `--signal` on `--ground` | #c2410c / #f7f7f8 | **4.84** | #f97316 / #0e1014 | **6.79** | 3 | pass |
| Status dot: green | `--ok-dot` on `--slab` | #0a9b5a / #ffffff | **3.59** | #32d583 / #16191f | **9.20** | 3 | pass |
| Status dot: amber | `--warn-dot` on `--slab` | #dc6803 / #ffffff | **3.49** | #fdb022 / #16191f | **9.56** | 3 | pass |
| Status dot: red | `--bad-dot` on `--slab` | #f04438 / #ffffff | **3.76** | #f97066 / #16191f | **6.32** | 3 | pass |
| Status dot: blue | `--info-dot` on `--slab` | #2e90fa / #ffffff | **3.24** | #53b1fd / #16191f | **7.61** | 3 | pass |
| Working-now swimlane: shift outline | `--ink-subtle` on lane (`--ink` 4.5% over `--slab`) | #5d6675 / #f4f5f5 | **5.31** | #9aa3b0 / #202329 | **6.18** | 3 | pass |
| Working-now swimlane: clocked in | `--ink` on lane | #111827 / #f4f5f5 | **16.24** | #f3f4f6 / #202329 | **14.31** | 3 | pass |
| Working-now swimlane: break | `--warn-dot` on lane | #dc6803 / #f4f5f5 | **3.19** | #fdb022 / #202329 | **8.55** | 3 | pass |

### Fixed pairs (not themed tokens)

| Use | fg / bg | Ratio |
|---|---|---|
| Destructive button (light) | #ffffff / #b42318 | **6.57** |
| Destructive button (dark) | #ffffff / #d92d20 | **4.83** |
| Bell count badge | #ffffff / #d92d20 | **4.83** |
| Chat unread badge (top bar and phone Chat cell) | #ffffff / #dc2626 | **4.83** |
| @mention of someone else, and your own reaction chips | `--signal-text` / `--signal-soft`: #b93a0a / #fff1e8 · #fb8a4a / #2a1a10 | **5.17** · **7.05** |
| @mention of you | `--warn` / `--warn-soft`: #92400e / #fef3c7 · #fcd34d / #2a2110 | **6.37** · **11.00** |
| Tooltip (light) | #ffffff / #111827 | **17.74** |
| Tooltip (dark) | #111827 / #f3f4f6 | **16.12** |



### Avatar initials tints

| Tint | Light fg / bg | Ratio | Dark fg / bg | Ratio |
|---|---|---|---|---|
| Blue | #175CD3 / #EFF8FF | 5.57 | #93C5FD / #13213A | 8.91 |
| Green | #067647 / #ECFDF3 | 5.40 | #6EE7A8 / #11261B | 10.37 |
| Purple | #6941C6 / #F4F3FF | 6.02 | #C4B5FD / #221A3A | 8.91 |
| Orange | #B93A0A / #FFF1E8 | 5.17 | #FDBA8C / #2A1A10 | 10.03 |
| Pink | #C11574 / #FDF2FA | 5.31 | #F9A8D4 / #2D1424 | 9.36 |
| Teal | #107569 / #F0FDF9 | 5.34 | #5EEAD4 / #0F2622 | 10.75 |

## 8. Motion

| Token | Value | Use |
|---|---|---|
| `--dur-press` | 120ms | Button press scale |
| `--dur-ui` | 160ms | Hover colour, nav, chips |
| `--dur-pop` | 160ms | Menus, popovers, tooltips |
| `--dur-dialog` | 200ms | Dialogs |
| `--dur-drawer` | 280ms | Sheets and drawers |
| `--dur-settle` | 260ms | Content arrival (6px rise + fade, 30ms stagger capped at 8) |
| `--ease-out` | cubic-bezier(0.23, 1, 0.32, 1) | Default |

Reduced motion: arrivals become a 200ms fade, drawers and dialogs fade in place, skeletons hold still, presence pulses stop.

## 9. Accessibility checklist

WCAG 2.2 AA everywhere (body text clears AAA): visible 2px focus ring with 2px offset on every control; skip link to `#main`; landmarks (`nav` sidebar, `header` top bar, `main`); 44px touch targets on coarse pointers; inputs ≥ 16px on touch; status = icon + word; charts have a table alternative; dialogs trap focus (Radix); toasts announce politely (Sonner).

## 10. Screens

Take reference screenshots against a local server running the demo seed (fictional data only) with `node scripts/ui-shots.mjs --base http://localhost:<port> --employee "<name>" --manager "<name>"` (names from the development sign-in list). It captures sign-in, dashboards, tasks, chat and payroll in light and dark at 1440 and 390 px into `.data/shots/ui`.
