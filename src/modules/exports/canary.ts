/**
 * Pricing canary (PROP-04, extended to exports by PROP-06/DOC). Pure helpers used both at
 * render time (an export for a non-priced audience FAILS if any pricing value appears in
 * its text) and by the CI canary tests (PDF text, DOCX XML, share pages).
 */
import { inflateRawSync } from "node:zlib";

/** Sentinels seeded/injected by tests. Never real values. */
export const PRICE_CANARY_LABEL = "PRICE_CANARY_7391";
export const PRICE_CANARY_MINOR = 739_173; // 7,391.73

export function normalizeForScan(text: string): string {
  return text.normalize("NFKC").replace(/[\u00a0\u2009\u202f]/g, " ");
}

const AMOUNT = /^-?[\d,]+(\.\d+)?$/;
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Needles found in `text` (case-sensitive for amounts, insensitive for labels).
 * Amount needles match as whole numbers only: "1200" is found in "$1200" or "1,200 USD" but
 * not inside "12000", a content hash ("…a1200f…"), a UUID segment ("-1200-") or "1200.5".
 */
export function findNeedles(text: string, needles: readonly string[]): string[] {
  const t = normalizeForScan(text);
  const lower = t.toLowerCase();
  return needles.filter((n) => {
    if (!n) return false;
    if (AMOUNT.test(n)) return new RegExp(`(?<![\\w.,-])${reEscape(n)}(?![\\w-]|[.,]\\d)`).test(t);
    return t.includes(n) || lower.includes(n.toLowerCase());
  });
}

/**
 * Text of every XML part in a DOCX (document, headers, footers, docProps, numbering …),
 * tags stripped, so canary strings split across runs are still found. Media parts skipped.
 */
export function docxTextParts(bytes: Uint8Array): { name: string; xml: string; text: string }[] {
  const buf = Buffer.from(bytes);
  const out: { name: string; xml: string; text: string }[] = [];
  // Walk the central directory (end-of-central-directory record is within the last 64 KB).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a ZIP file");
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let e = 0; e < entries; e++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    const xml = data.toString("utf8");
    out.push({ name, xml, text: xml.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'") });
  }
  return out;
}

/**
 * Scan a DOCX: every XML part (raw and tag-stripped). Returns `part: needle` hits.
 * Pure-integer attribute values (twips, EMUs, sizes, ids: `w:after="1800"`) are layout
 * numbers, never document text, so they are blanked before matching amounts; any
 * attribute that carries text (alt text, titles, properties) is still scanned.
 */
export function scanDocx(bytes: Uint8Array, needles: readonly string[]): string[] {
  const hits: string[] = [];
  for (const part of docxTextParts(bytes)) {
    const xml = part.xml.replace(/="-?\d+"/g, '=""');
    for (const n of findNeedles(xml + "\n" + part.text, needles)) hits.push(`${part.name}: ${n}`);
  }
  return hits;
}
