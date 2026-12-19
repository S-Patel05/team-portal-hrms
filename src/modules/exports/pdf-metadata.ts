import { APP_NAME } from "@/config/brand";
/**
 * PDF document information (DOC-STYLE D4: the full content hash lives in the PDF metadata). Chrome writes only
 * /Title, so the export appends an INCREMENTAL UPDATE: a new Info dictionary, a one-entry xref section and a
 * trailer that points back (/Prev) at Chrome's. The original bytes are untouched, so every page, font and the
 * TOC check stay exactly as rendered. Pure; no dependency.
 *
 * Only classic xref tables are updated (what Chrome's Skia backend writes). A PDF whose last section is an xref
 * stream, or anything unexpected, is returned unchanged: metadata is a convenience, never a reason to fail.
 */

export interface PdfInfo {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator?: string;
}

/** A PDF text string as UTF-16BE hex with a BOM: safe for any character ("·", "—", accents). */
function pdfText(value: string): string {
  const bytes: number[] = [0xfe, 0xff];
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    const units = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp];
    for (const u of units) bytes.push(u >> 8, u & 0xff);
  }
  return `<${Buffer.from(bytes).toString("hex").toUpperCase()}>`;
}

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `(D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z)`;
}

/** Append an Info dictionary as an incremental update; unchanged bytes when the file is not a classic-xref PDF. */
export function withPdfInfo(bytes: Buffer, info: PdfInfo, now = new Date()): Buffer {
  const tail = bytes.subarray(Math.max(0, bytes.length - 4096)).toString("latin1");
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  const trailerAt = tail.lastIndexOf("trailer");
  if (!sx || trailerAt === -1) return bytes;
  const trailer = tail.slice(trailerAt, tail.lastIndexOf("startxref"));
  const size = /\/Size\s+(\d+)/.exec(trailer);
  const root = /\/Root\s+(\d+\s+\d+\s+R)/.exec(trailer);
  if (!size || !root || /\/Encrypt\b/.test(trailer)) return bytes;
  const prev = Number(sx[1]);
  const objNo = Number(size[1]);
  const head = bytes[bytes.length - 1] === 0x0a ? "" : "\n";
  const obj =
    `${objNo} 0 obj\n<< /Title ${pdfText(info.title)} /Author ${pdfText(info.author)} /Subject ${pdfText(info.subject)} /Keywords ${pdfText(info.keywords)}` +
    ` /Creator ${pdfText(info.creator ?? APP_NAME)} /Producer ${pdfText(`${APP_NAME} (Chrome Skia/PDF)`)} /CreationDate ${pdfDate(now)} /ModDate ${pdfDate(now)} >>\nendobj\n`;
  const objOffset = bytes.length + Buffer.byteLength(head, "latin1");
  const xrefOffset = objOffset + Buffer.byteLength(obj, "latin1");
  const xref = `xref\n${objNo} 1\n${String(objOffset).padStart(10, "0")} 00000 n \ntrailer\n<< /Size ${objNo + 1} /Root ${root[1]} /Info ${objNo} 0 R /Prev ${prev} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.concat([bytes, Buffer.from(head + obj + xref, "latin1")]);
}
