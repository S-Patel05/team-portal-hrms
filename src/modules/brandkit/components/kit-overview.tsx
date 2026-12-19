import { Section } from "@/components/shell/section";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { StatusBadge } from "@/components/shell/status-badge";
import { Banner } from "@/components/shell/banner";
import { dayText } from "@/modules/exports/components/output-row";
import { DOCUMENT_TIME_ZONES } from "@/modules/exports/dates";
import { ASSET_SLOTS, ASSET_SLOT_INFO, type KitDTO } from "../model";

/** A 120px paper preview (§11.13): the asset on a small sheet, in both themes. */
export function AssetPreview({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  return (
    <span className={`sheet flex h-16 w-[7.5rem] shrink-0 items-center justify-center overflow-hidden rounded-[10px] p-2 ${className ?? ""}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL preview of a private asset
        <img src={src} alt={alt} className="max-h-full max-w-full object-contain" />
      ) : (
        <span className="text-meta font-normal text-sheet-muted">Not added</span>
      )}
    </span>
  );
}

/** Read-only view of the active kit: details, assets with paper previews, terms, and how the signature block prints. */
export function ActiveKit({ kit, timeZone }: { kit: KitDTO; timeZone: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <div className="flex min-w-0 flex-col gap-5">
        <Section title="Company details" description="Printed on the cover, the signature block and the footer of every document.">
          <KeyValueGrid
            columns={2}
            items={[
              { label: "Company", value: kit.companyName },
              { label: "Legal entity", value: kit.legalEntityName },
              { label: "Signatory", value: `${kit.signatoryName}, ${kit.signatoryTitle}` },
              { label: "Signed copies by", value: `${kit.signedCopyIssuers.map((i) => i.name).join(", ") || "The Owner"}${kit.signedCopyIssuersDefault ? " (default: the Owner only)" : ""}` },
              { label: "Paper size", value: kit.pageSize === "letter" ? "US Letter" : "A4" },
              { label: "Time zone on documents", value: DOCUMENT_TIME_ZONES.find((z) => z.id === kit.timeZone)?.label ?? kit.timeZone },
              { label: "Contact", value: [kit.email, kit.phone].filter(Boolean).join(" · ") },
              { label: "Location", value: kit.location },
              { label: "Footer line", value: kit.footerNote, wide: true },
            ]}
          />
        </Section>

        <Section title="Logo, letterhead, signature and seal" count={ASSET_SLOTS.filter((s) => kit.assets[s]).length} description="The signature and seal print only on agreed client copies.">
          <ul className="divide-y divide-line">
            {ASSET_SLOTS.map((slot) => {
              const a = kit.assets[slot];
              const info = ASSET_SLOT_INFO[slot];
              return (
                <li key={slot} className="flex min-h-[5.5rem] items-center gap-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-row text-ink">{info.label}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-meta text-ink-2">
                      {a ? <StatusBadge tone="ok">Added</StatusBadge> : info.required ? <StatusBadge tone="bad">Missing</StatusBadge> : <StatusBadge tone="neutral">Not added</StatusBadge>}
                      {info.required ? "Needed" : "Optional"}
                    </p>
                  </div>
                  <AssetPreview src={a?.previewDataUrl} alt={info.label} />
                </li>
              );
            })}
          </ul>
        </Section>

        <Section
          title={kit.legalTitle}
          count={kit.legalSections.length}
          description="Copied word for word into the legal pages of every document."
          actions={kit.legalReviewPending ? <StatusBadge tone="wait">Waiting for a lawyer</StatusBadge> : <StatusBadge tone="ok">Reviewed</StatusBadge>}
        >
          {kit.legalReviewPending && (
            <Banner tone="wait" className="mb-4" title="A lawyer should review these terms before a client signs.">
              They were copied from the website. This note shows only here, never on documents.
            </Banner>
          )}
          <div
            tabIndex={0}
            role="region"
            aria-label="Terms and conditions preview, scrolls"
            className="max-h-96 overflow-y-auto rounded-[10px] pr-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {kit.legalSections.map((s, i) => (
              <div key={s.heading} className={i === 0 ? "" : "mt-4 border-t border-line pt-4"}>
                <h3 className="text-row text-ink">{s.heading}</h3>
                {s.paragraphs.map((p, j) => (
                  <p key={j} className="mt-1.5 max-w-[68ch] text-body leading-[1.55] text-ink">
                    {p}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </Section>
      </div>

      {/* How the signature block prints: a paper sheet, the same object as on the exports. */}
      <aside aria-label="Signature block preview" className="xl:sticky xl:top-20">
        <h3 className="mb-3 text-section text-ink">How the signature block prints</h3>
        <div className="sheet rounded-[var(--r-tile)] p-5 shadow-2">
          <div className="relative border-t border-sheet-ink pt-2">
            <p className="text-cell font-semibold text-sheet-ink">For {kit.companyName}</p>
            <div className="mt-2 flex h-12 items-end border-b border-sheet-muted">
              {kit.assets.signature?.previewDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- data URL preview
                <img src={kit.assets.signature.previewDataUrl} alt="" className="max-h-11 max-w-[10rem] object-contain" />
              )}
            </div>
            <p className="mt-0.5 text-2xs text-sheet-muted">Signature</p>
            <p className="mt-2 border-b border-sheet-line text-cell text-sheet-ink">{kit.signatoryName}</p>
            <p className="text-2xs text-sheet-muted">Name</p>
            <p className="mt-2 border-b border-sheet-line text-cell text-sheet-ink">{kit.signatoryTitle}</p>
            <p className="text-2xs text-sheet-muted">Title</p>
            {kit.assets.seal?.previewDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- data URL preview
              <img src={kit.assets.seal.previewDataUrl} alt="" className="absolute top-12 right-0 size-20 object-contain opacity-90" />
            )}
          </div>
        </div>
        <p className="mt-3 text-meta text-ink-2">
          Published {dayText(kit.publishedAt!, timeZone)} by {kit.publishedByName ?? "someone no longer here"}.
        </p>
      </aside>
    </div>
  );
}
