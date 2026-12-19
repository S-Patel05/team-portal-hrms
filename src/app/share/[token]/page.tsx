import type { Metadata } from "next";
import { format } from "date-fns";
import { inZone } from "@/platform/time";
import { CircleCheck, Download, Info, LinkIcon, Mail, PenLine, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppLogo, MarkAssembly } from "@/components/shell/brand";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { AreaTile } from "@/components/shell/area-tile";
import { Banner } from "@/components/shell/banner";
import { openShareLink, publicShareView } from "@/modules/share/public";
import { loadCompanySettings } from "@/modules/settings/service";
import { DocBody, Outline, CommercialTerms } from "@/modules/share/components/doc-reader";
import { AckForm } from "@/modules/share/components/ack-form";
import { sharePrintCss } from "@/modules/share/components/print-css";
import { DemoFrame } from "@/modules/demos/components/demo-frame";
import { shareFrameUrl } from "@/modules/demos/frame-token";
import { displayHash, shortHash } from "@/modules/exports/model";
import { MAPPING_APPENDIX_TITLE, baselinedDateLabel, docTypeLabel, splitBackMatter, splitFrontMatter, termsTitle } from "@/modules/exports/frame";
import { COMMERCIAL_BLOCK_ID, withCommercialSlot } from "@/modules/exports/commercial-layout";
import { documentTimeZone, formatDocumentDate } from "@/modules/exports/dates";

/**
 * Public share page (DOC-05). No account: the token is the credential. Renders ONLY the
 * frozen client snapshot of the pinned version. Invalid, expired and revoked links get the
 * same page. Not indexed; no referrer; never cached.
 *
 * Composition (DIRECTION.md §11.12): the floor at full width, a masthead with the wordmark,
 * the Display title and the standfirst, then the document as a paper sheet with its contents
 * rail and the link's facts beside it. No node unless an acknowledgement is required.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared document",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

/** Expired, revoked, unknown or rate-limited: the shared status-screen shape (tile, title, one sentence, two buttons). */
async function Unavailable({ rateLimited }: { rateLimited?: boolean }) {
  // The company's own public contact details (Settings), never a hard-coded address.
  const company = await loadCompanySettings().catch(() => null);
  const email = company?.contact.email?.trim() || null;
  const site = company?.contact.website?.trim() || null;
  const siteUrl = site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null;
  const siteLabel = site?.replace(/^https?:\/\//i, "").replace(/\/$/, "") ?? null;
  return (
    <div className="relative isolate flex min-h-dvh flex-col bg-canvas text-ink">
      <header className="flex h-16 items-center px-6 md:px-12">
        <AppLogo className="h-5" />
      </header>
      <main className="grid flex-1 grid-cols-1 items-center gap-10 px-6 pb-16 md:px-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <div className="max-w-[34rem]">
          <AreaTile icon={rateLimited ? RotateCw : LinkIcon} hue={rateLimited ? "sky" : "slate"} size="md" />
          <h1 className="font-voice mt-5 text-[1.5rem] leading-[1.25] font-semibold tracking-[-0.01em] text-balance text-ink md:text-[1.75rem]">
            {rateLimited ? "Too many tries from this connection" : "This link isn’t available any more"}
          </h1>
          <p className="mt-3 text-read text-pretty text-ink-2">
            {rateLimited
              ? "Wait a minute, then reload the page. The document is still here."
              : `It may have expired, or a newer version replaced it. Your contact at ${company?.name ?? "the company"} can send you a new link.`}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {rateLimited ? (
              <Button variant="primary" asChild>
                <a href="">
                  <RotateCw data-icon="inline-start" aria-hidden /> Reload the page
                </a>
              </Button>
            ) : email ? (
              <Button variant="primary" asChild>
                <a href={`mailto:${email}?subject=A%20new%20document%20link%2C%20please`}>
                  <Mail data-icon="inline-start" aria-hidden /> Ask for a new link
                </a>
              </Button>
            ) : null}
            {siteUrl && (
              <Button variant="outline" asChild>
                <a href={siteUrl}>Visit {siteLabel}</a>
              </Button>
            )}
          </div>
          {!rateLimited && email && <p className="mt-4 text-meta text-ink-2">Or write to {email}.</p>}
        </div>
        <div className="hidden justify-center lg:flex" aria-hidden>
          <MarkAssembly size={220} apart assemble={false} />
        </div>
      </main>
    </div>
  );
}

const SETTLE = (i: number) => ({ "--i": i }) as React.CSSProperties;

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const res = await openShareLink(token, "view");
  if (!res.ok) return <Unavailable rateLimited={res.reason === "rate_limited"} />;
  const view = await publicShareView(res.link, null);
  const { snapshot } = view;
  const { meta, kit } = snapshot;
  // The reading guide is front matter, printed unnumbered, so sections number exactly as in the PDF and Word copies.
  const { front, blocks: frontless } = splitFrontMatter(snapshot.blocks);
  // A proposal's requirements-by-option mapping is Appendix B, after the terms, unnumbered (as in the PDF and Word copies).
  const { back, blocks: bodyBlocks } = splitBackMatter(frontless, meta.kind);
  // Priced links only: the numbered "Commercial terms" section sits before "Next steps", as in the PDF and Word copies.
  const body = withCommercialSlot(bodyBlocks, snapshot.commercial);
  const after = snapshot.commercial ? { [COMMERCIAL_BLOCK_ID]: <CommercialTerms section={snapshot.commercial} /> } : {};
  // Dates are calendar dates in the document's declared time zone (the pinned kit's), never the server's.
  const zone = documentTimeZone(meta.timeZone ?? kit.timeZone);
  const imageUrl = (fileId: string) => `/share/${token}/image/${fileId}`;
  // Bound to this link: revoking it stops the embedded demo as well as the page.
  const demoSrc = view.demo ? shareFrameUrl(view.demo.id, view.linkId, 60 * 60) : null;
  const docType = docTypeLabel(meta.kind, meta.proposal);
  const brief = meta.kind === "proposal" && meta.proposal?.docKind === "brief";
  const severalOptions = (meta.proposal?.options.length ?? 0) > 1;
  // A Build Blueprint has no section numbers (DOC-STYLE A1), as in its PDF and Word copies.
  const numbered = meta.kind !== "blueprint";
  const lead =
    brief
      ? "What will be built, how each requirement is accepted, and how changes are controlled after sign-off."
      : meta.kind === "proposal"
      ? severalOptions
        ? "The options we propose, what each one delivers, and how we would deliver it."
        : "What we would deliver, and how we would deliver it."
      : meta.kind === "blueprint"
        ? "What to keep, what to connect, where automation or AI fits, what may need building, and the next step we propose."
        : "What the system must do, how each requirement is accepted, and how changes are controlled after sign-off.";
  const expires = formatDocumentDate(view.expiresAt, zone);
  const baselined = meta.baselinedAt ? baselinedDateLabel(meta, kit.timeZone) : null;
  const canDownload = view.hasPdf && view.pdfReady;
  const acknowledged = view.acknowledgements.length > 0;
  const pricingNote = meta.kind !== "proposal" || (brief && !snapshot.commercial);
  const terms = termsTitle(meta.kind, kit.legalTitle);

  return (
    <div className="kw-share relative isolate min-h-dvh bg-canvas text-ink">
      <style>{sharePrintCss(kit.pageSize)}</style>

      {/* Top bar: wordmark, what this is, the primary action (Acknowledge, until it is recorded) and the PDF. */}
      <header data-print="hide" className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 md:px-8">
          <div className="flex min-w-0 items-center gap-4">
            <AppLogo className="h-5 shrink-0" />
            <span className="hidden min-w-0 truncate text-ui text-ink-2 sm:inline">
              {docType} · <span className="tabular">{meta.documentNumber}</span> · {view.versionLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant={acknowledged ? "outline" : "primary"} asChild>
              <a href="#acknowledge">
                {acknowledged ? <CircleCheck data-icon="inline-start" aria-hidden /> : <PenLine data-icon="inline-start" aria-hidden />}{" "}
                <span className="max-[479px]:sr-only">{acknowledged ? "Confirmed" : "Confirm you read it"}</span>
              </a>
            </Button>
            {canDownload && (
              <Button variant="outline" asChild>
                <a href={`/share/${token}/download`}>
                  <Download data-icon="inline-start" aria-hidden /> <span className="max-[479px]:sr-only">Download </span>PDF
                </a>
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] px-4 pb-16 md:px-8">
        {/* Masthead (§5.1, read variant): folio · Display · standfirst. */}
        <header className="kw-settle pt-10 md:pt-14" style={SETTLE(0)}>
          <p className="mb-2 text-meta text-ink-2">
            {docType} · <span className="tabular">{meta.documentNumber}</span> · {view.versionLabel}
            {baselined && <> · agreed {baselined}</>}
          </p>
          <h1 className="max-w-[40ch] text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.015em] text-balance text-ink md:text-[1.75rem]">{meta.title}</h1>
          <p className="mt-2 max-w-[68ch] text-read text-pretty text-ink-2">
            Shared by {kit.companyName} for {meta.clientName}. You can read it, print it and confirm you have read it until <span className="tabular font-medium text-ink">{expires}</span>.
          </p>
          {view.newerVersionExists && (
            <Banner tone="info" icon={Info} className="mt-5 max-w-[68ch]" title="A newer version of this document exists.">
              This link still shows {view.versionLabel}, the version it was shared for. Ask your contact at {kit.companyName} for the latest.
            </Banner>
          )}
        </header>

        <div data-print="flow" className="mt-8 grid gap-8 md:mt-10 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,760px)_20rem] xl:justify-between">
          {/* Contents: a rail on wide screens, a disclosure on phones. */}
          <nav data-print="hide" aria-label="Contents" className="kw-settle lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-5.5rem)] lg:self-start lg:overflow-y-auto" style={SETTLE(2)}>
            <details className="group border-y border-line py-2 lg:border-0 lg:py-0" open>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-2 text-label text-ink lg:pointer-events-none lg:mb-1 lg:min-h-0">
                Contents
                <span aria-hidden className="text-meta text-ink-2 lg:hidden">
                  <span className="group-open:hidden">Show</span>
                  <span className="hidden group-open:inline">Hide</span>
                </span>
              </summary>
              <div className="mt-1 lg:mt-0">
                <Outline blocks={body} numbered={numbered} />
                <ol className="mt-2 border-t border-line pt-2 text-ui">
                  {view.demo && (
                    <li>
                      <a href="#demo" className="flex min-h-8 items-center rounded-[8px] px-2 py-1 text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:min-h-11">
                        Interactive demo
                      </a>
                    </li>
                  )}
                  <li>
                    <a href="#acknowledge" className="flex min-h-8 items-center rounded-[8px] px-2 py-1 text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:min-h-11">
                      Confirm you read it
                    </a>
                  </li>
                  <li>
                    <a href="#terms" className="flex min-h-8 items-center rounded-[8px] px-2 py-1 text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:min-h-11">
                      {terms}
                    </a>
                  </li>
                  {back.mapping?.length ? (
                    <li>
                      <a href="#appendix-b" className="flex min-h-8 items-center rounded-[8px] px-2 py-1 text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:min-h-11">
                        {MAPPING_APPENDIX_TITLE}
                      </a>
                    </li>
                  ) : null}
                </ol>
              </div>
            </details>
          </nav>

          <main className="min-w-0">
            {/* The document, on paper (§5.6). */}
            <PaperSheet
              index={1}
              kicker={{
                left: `${kit.companyName} · for ${meta.clientName}`,
                right: `${view.versionLabel}${baselined ? ` · ${baselined}` : ""}`,
              }}
              className="md:pl-[5.5rem]"
            >
              <article className="kw-share-doc max-w-[68ch]">
                <p className="kw-standfirst mb-10 text-sheet-ink">{lead}</p>
                {front.howToRead?.length ? (
                  <section aria-labelledby="how-to-read" className="mb-10 border-b border-line pb-8">
                    <h2 id="how-to-read" className="kw-head mb-3 text-[1.625rem] text-ink">
                      How to read this document
                    </h2>
                    <DocBody blocks={front.howToRead} imageUrl={imageUrl} numbered={false} />
                  </section>
                ) : null}
                <DocBody blocks={body} imageUrl={imageUrl} numbered={numbered} diagrams={view.diagrams} after={after} />

                {back.mapping?.length ? (
                  <section id="appendix-b" aria-labelledby="appendix-b-title" className="mt-12 scroll-mt-24 border-t border-line pt-6">
                    <h2 id="appendix-b-title" className="kw-head mb-3 text-[1.625rem] text-ink">
                      {MAPPING_APPENDIX_TITLE}
                    </h2>
                    <DocBody blocks={back.mapping} imageUrl={imageUrl} numbered={false} />
                  </section>
                ) : null}

                <section id="terms" aria-labelledby="terms-title" className="mt-12 scroll-mt-24 border-t border-line pt-6">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h2 id="terms-title" className="kw-head text-[1.625rem] text-ink">
                        {terms}
                      </h2>
                      <span className="text-meta text-ink-2">
                        Legal kit version {kit.version} · <span className="group-open:hidden">Show</span>
                        <span className="hidden group-open:inline">Hide</span>
                      </span>
                    </summary>
                    <div className="mt-4">
                      <p className="text-meta text-ink-2">
                        Copied word for word from the {kit.companyName} legal kit, version {kit.version}. The contracting company is {kit.legalEntityName}.
                      </p>
                      {kit.legal.map((s) => (
                        <div key={s.heading} className="mt-5 border-t border-line pt-4">
                          <h3 className="text-body font-semibold text-ink">{s.heading}</h3>
                          {s.paragraphs.map((p, i) => (
                            <p key={i} className="mt-2 text-body leading-[1.55] text-ink">
                              {p}
                            </p>
                          ))}
                        </div>
                      ))}
                    </div>
                  </details>
                </section>
              </article>

              {/* Company block: the sheet's foot, as on every company document. */}
              <footer className="mt-12 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-line pt-4 text-cell text-ink-muted">
                <span>
                  {kit.companyName}
                  {kit.location ? ` · ${kit.location}` : ""}
                  {kit.email ? ` · ${kit.email}` : ""}
                </span>
                <span>Confidential · for {meta.clientName} only</span>
              </footer>
            </PaperSheet>

            {view.demo && demoSrc && (
              <section data-print="hide" id="demo" aria-labelledby="demo-title" className="kw-settle mt-14 scroll-mt-20" style={SETTLE(4)}>
                <h2 id="demo-title" className="text-section text-ink">
                  Try it: the {view.demo.tierName} demo
                </h2>
                <p className="mt-2 max-w-[68ch] text-body text-ink-2">
                  A clickable walkthrough of this option with made-up data. Switch roles and options at the top. Each screen names the requirements it answers. Nothing you type leaves your browser.
                </p>
                <DemoFrame src={demoSrc} title={`Interactive demo: ${view.demo.tierName}`} label={`${view.demo.tierName} · ${view.versionLabel}`} className="mt-5" />
              </section>
            )}

            {/* not "ack-title": that id belongs to the signer's Title field in AckForm */}
            <section data-print="hide" id="acknowledge" aria-labelledby="acknowledge-title" className="kw-settle mt-14 scroll-mt-20" style={SETTLE(5)}>
              <div className="overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1">
                <div className="flex items-start gap-4 border-b border-line bg-hero px-5 py-5 md:px-7">
                  <AreaTile icon={acknowledged ? CircleCheck : PenLine} hue={acknowledged ? "green" : "gold"} />
                  <div className="min-w-0">
                    <h2 id="acknowledge-title" className="font-voice text-[1.25rem] leading-[1.25] font-semibold tracking-[-0.01em] text-ink md:text-[1.375rem]">
                      {acknowledged ? "Thank you. Your confirmation is recorded." : `Confirm you have read ${view.versionLabel}`}
                    </h2>
                    <p className="mt-1.5 max-w-[64ch] text-body text-pretty text-ink-2">
                      We keep your name, email, the time and which version you read. This is not a contract signature. The agreement is signed separately.
                    </p>
                  </div>
                </div>
                <div className="px-5 py-5 md:px-7 md:py-6">
                  {acknowledged && (
                    <ul className="mb-6 space-y-2" aria-label="Confirmations recorded">
                      {view.acknowledgements.map((a, i) => (
                        <li key={i} className="flex items-start gap-2.5 rounded-[var(--r-tile)] bg-ok-bg px-3.5 py-2.5 text-ui text-ink">
                          <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
                          <span className="min-w-0">
                            <span className="font-semibold">{a.signerName}</span>
                            {a.signerTitle ? `, ${a.signerTitle}` : ""} confirmed on{" "}
                            <span className="tabular">{format(inZone(new Date(a.acknowledgedAt), "UTC"), "EEE d MMM yyyy, h:mm a")} UTC</span>
                            {a.emailVerified ? " · email checked" : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <AckForm
                    token={token}
                    statement={view.statement}
                    versionLabel={view.versionLabel}
                    hashShort={shortHash(view.contentHash)}
                    requireEmailCode={view.requireEmailCode}
                    presetName={view.recipientName}
                    presetEmail={view.recipientEmail}
                  />
                </div>
              </div>
            </section>
          </main>

          {/* The link's facts, as ledger rows beside the sheet. */}
          <aside data-print="hide" aria-label="About this link" className="kw-settle hidden xl:block xl:sticky xl:top-[4.5rem] xl:self-start" style={SETTLE(3)}>
            <h2 className="mb-2 text-section text-ink">About this link</h2>
            <Ledger className="text-body">
              <LedgerRow label="Version" value={view.versionLabel} />
              <LedgerRow label="Document" value={<span className="tabular">{meta.documentNumber}</span>} />
              {baselined && <LedgerRow label="Agreed on" value={baselined} />}
              <LedgerRow label="Open until" value={expires} />
              <LedgerRow label="Your confirmation" state={acknowledged ? <StatusBadge tone="ok">Recorded</StatusBadge> : <StatusBadge tone="wait">Not yet</StatusBadge>} />
              <LedgerRow
                lines={2}
                label="Fingerprint"
                meta={
                  <span className="tabular break-all whitespace-normal" title={view.contentHash}>
                    {displayHash(view.contentHash)}
                  </span>
                }
              />
            </Ledger>
            <p className="mt-4 text-meta text-ink-2">
              The fingerprint proves which text you read. This link always shows the same version.{pricingNote ? " Prices and payment terms are in the proposal and agreement, not in this document." : ""}
            </p>
          </aside>
        </div>
      </div>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-1.5 px-4 py-6 text-meta text-ink-2 sm:flex-row sm:items-baseline sm:justify-between md:px-8">
          <span>{kit.footerNote || [kit.companyName, kit.location, kit.website].filter(Boolean).join(" · ")}</span>
          <span>Confidential · shared for {meta.clientName} only</span>
        </div>
      </footer>
    </div>
  );
}
