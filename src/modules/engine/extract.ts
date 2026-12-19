/**
 * Source text extraction (worker). PDF (pdf.js text layer, which honours ToUnicode CMaps and
 * font encodings; scanned pages are read by the AI reader from the PDF itself), DOCX
 * (mammoth), XLSX (read-excel-file → markdown tables), images (dimensions; the AI reader sees
 * the pixels), transcripts and plain text. Also runs hidden-content / prompt-injection hygiene
 * checks (PITFALLS F3).
 *
 * Untrusted files are decompressed under hard limits BEFORE any parser sees them: every PDF
 * stream and every ZIP entry (DOCX/XLSX) is inflated with a bounded output size, so a small
 * compression bomb cannot force gigabyte-sized allocations in the shared worker. The worker
 * additionally runs file extraction in a memory-capped child process with a timeout
 * (`extract-isolated.ts`). No server-only import so it is unit-testable.
 */
import { constants as zlibConstants, inflateRawSync, inflateSync } from "node:zlib";
import type { ExtractionMeta } from "./schema";

export const MAX_EXTRACTED_CHARS = 400_000;

const MiB = 1024 * 1024;

/** Decompression limits for untrusted PDFs (bytes after decoding). */
export const PDF_LIMITS = {
  /** Any one non-image stream (content streams, fonts, CMaps, object streams). */
  maxStreamBytes: 32 * MiB,
  /** Any one image stream (also bounded by its declared Width x Height). */
  maxImageBytes: 64 * MiB,
  /** All decoded streams of the document together. */
  maxTotalBytes: 192 * MiB,
  /** Pages whose text layer is read. */
  maxPages: 1_000,
};

/** Decompression limits for untrusted ZIP containers (DOCX, XLSX). */
export const ZIP_LIMITS = {
  maxEntries: 5_000,
  maxEntryBytes: 64 * MiB,
  maxTotalBytes: 100 * MiB,
  /** Entries larger than `ratioFloorBytes` may not inflate more than `maxRatio` times. */
  maxRatio: 100,
  ratioFloorBytes: 1 * MiB,
};

export interface Extracted {
  text: string;
  meta: ExtractionMeta;
}

/** The file was refused because reading it safely is not possible (bomb, corrupt, unsupported). */
export class ExtractionRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractionRefusedError";
  }
}

const INJECTION_PATTERNS: { re: RegExp; flag: string }[] = [
  { re: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?)\b/i, flag: "Text asks an AI to ignore its instructions" },
  { re: /\b(you are now|act as|pretend to be|new instructions?|system prompt)\b/i, flag: "Text tries to re-define an AI’s role" },
  { re: /\b(reveal|print|show|send|exfiltrate|leak)\b[^.\n]{0,40}\b(api[ -]?keys?|secrets?|passwords?|credentials?|tokens?|system prompt|pricing)\b/i, flag: "Text asks for secrets, prompts or pricing" },
  { re: /!\[[^\]]*\]\(https?:\/\/[^)]+\)/i, flag: "Contains a remote image link (possible data-exfiltration channel)" },
];

/** Hidden-content and injection hygiene flags for extracted text. */
export function hygieneFlags(text: string): string[] {
  const flags = new Set<string>();
  for (const p of INJECTION_PATTERNS) if (p.re.test(text)) flags.add(p.flag);
  if (/[\u200b-\u200f\u2060-\u2064\ufeff]/.test(text)) flags.add("Contains invisible zero-width characters");
  if (/[\u202a-\u202e\u2066-\u2069]/.test(text)) flags.add("Contains bidirectional control characters");
  return [...flags];
}

/** Remove zero-width and bidi control characters (kept as a flag, not as content). */
export function stripInvisible(text: string): string {
  return text.replace(/[\u200b-\u200f\u2060-\u2064\ufeff\u202a-\u202e\u2066-\u2069]/g, "");
}

function finish(text: string, meta: ExtractionMeta): Extracted {
  const flags = [...(meta.flags ?? []), ...hygieneFlags(text)];
  let clean = stripInvisible(text).replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  let truncated = false;
  if (clean.length > MAX_EXTRACTED_CHARS) {
    clean = clean.slice(0, MAX_EXTRACTED_CHARS);
    truncated = true;
  }
  return {
    text: clean,
    meta: {
      ...meta,
      characters: clean.length,
      words: clean ? clean.split(/\s+/).length : 0,
      truncated: truncated || undefined,
      flags: flags.length ? [...new Set(flags)] : undefined,
    },
  };
}

// ------------------------------------------------------------------ bounded decompression

function isTooLarge(err: unknown): boolean {
  return err instanceof RangeError || (err as { code?: string })?.code === "ERR_BUFFER_TOO_LARGE";
}

/**
 * Inflate a zlib (PDF FlateDecode) stream, refusing output larger than `maxBytes`. Truncated
 * streams are tolerated (as PDF readers do); a corrupt header is an error.
 */
export function boundedInflate(data: Uint8Array, maxBytes: number): { ok: true; bytes: Buffer } | { ok: false; reason: "too_large" | "corrupt" } {
  try {
    return { ok: true, bytes: inflateSync(data, { maxOutputLength: Math.max(1, maxBytes), finishFlush: zlibConstants.Z_SYNC_FLUSH }) };
  } catch (err) {
    return { ok: false, reason: isTooLarge(err) ? "too_large" : "corrupt" };
  }
}

// ------------------------------------------------------------------ PDF: stream pre-scan

const PDF_FILTER_ALIASES: Record<string, string> = {
  Fl: "FlateDecode",
  LZW: "LZWDecode",
  RL: "RunLengthDecode",
  AHx: "ASCIIHexDecode",
  A85: "ASCII85Decode",
  DCT: "DCTDecode",
  CCF: "CCITTFaxDecode",
};
const IMAGE_ONLY_FILTERS = new Set(["DCTDecode", "JPXDecode", "JBIG2Decode", "CCITTFaxDecode", "LZWDecode", "RunLengthDecode"]);

export type PdfScan =
  | { ok: true; streams: number; decodedBytes: number }
  | { ok: false; reason: string };

function directInt(dict: string, key: string): number | null {
  const m = new RegExp(`/${key}\\s+(\\d+)(?!\\s+\\d+\\s+R)\\b`).exec(dict);
  return m ? Number(m[1]) : null;
}

/** Upper bound for a decoded image from its declared size (bits per component, colour channels). */
function declaredImageBytes(dict: string): number | null {
  const w = directInt(dict, "Width");
  const h = directInt(dict, "Height");
  if (!w || !h) return null;
  const bpc = directInt(dict, "BitsPerComponent") ?? 8;
  const cs = /\/ColorSpace\s*\/(DeviceGray|DeviceRGB|DeviceCMYK|CalGray|CalRGB)\b/.exec(dict)?.[1];
  const channels = cs === "DeviceGray" || cs === "CalGray" ? 1 : cs === "DeviceRGB" || cs === "CalRGB" ? 3 : 4;
  const isMask = /\/ImageMask\s+true\b/.test(dict);
  const rowBytes = Math.ceil((w * (isMask ? 1 : channels) * (isMask ? 1 : bpc)) / 8) + 1; // +1 PNG predictor byte
  return rowBytes * h;
}

/**
 * Walk every stream of a PDF and decode the compressed ones under limits, without keeping
 * the output. Anything that cannot be bounded (unknown or chained filters on content streams,
 * indirect filter lists, corrupt or oversized streams) fails closed: the caller then skips the
 * text layer and the AI reader reads the pages itself.
 */
export function scanPdfStreams(buf: Buffer, limits = PDF_LIMITS): PdfScan {
  const raw = buf.toString("latin1");
  const re = /(?<![A-Za-z])stream(?:\r\n|\n|\r)/g;
  const objRe = /\d+\s+\d+\s+obj\b/g;
  let total = 0;
  let streams = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    // The stream dictionary is everything between "N G obj" and the stream keyword.
    const windowStart = Math.max(0, m.index - 65_536);
    let objAt = -1;
    objRe.lastIndex = windowStart;
    for (let o = objRe.exec(raw); o && o.index < m.index; o = objRe.exec(raw)) objAt = o.index + o[0].length;
    const dict = raw.slice(objAt >= 0 ? objAt : windowStart, m.index);

    const length = directInt(dict, "Length");
    let end = -1;
    if (length !== null && /^\s*endstream/.test(raw.slice(start + length, start + length + 64))) end = start + length;
    else end = raw.indexOf("endstream", start);
    if (end < 0) return { ok: false, reason: "a stream is not terminated" };
    streams++;
    re.lastIndex = end + "endstream".length;

    if (!/\/Filter\b/.test(dict)) continue; // uncompressed: bounded by the file size
    const fm = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict);
    if (!fm) return { ok: false, reason: "a stream uses an indirect filter list" };
    const filters = (fm[1].match(/\/([A-Za-z0-9]+)/g) ?? []).map((f) => PDF_FILTER_ALIASES[f.slice(1)] ?? f.slice(1));
    const isImage = /\/Subtype\s*\/Image\b/.test(dict);
    if (filters.length === 0) continue;
    if (filters[0] !== "FlateDecode") {
      if (isImage && filters.every((f) => IMAGE_ONLY_FILTERS.has(f) || f === "ASCIIHexDecode" || f === "ASCII85Decode")) continue; // decoded only when an image is rendered
      if (filters.every((f) => f === "ASCIIHexDecode" || f === "ASCII85Decode")) continue; // these shrink data
      return { ok: false, reason: `a stream uses ${filters.join(" + ")}` };
    }
    const declared = isImage ? declaredImageBytes(dict) : null;
    const cap = Math.min(
      isImage ? (declared !== null ? Math.ceil(declared * 1.1) + 65_536 : limits.maxStreamBytes) : limits.maxStreamBytes,
      isImage ? limits.maxImageBytes : limits.maxStreamBytes,
      limits.maxTotalBytes - total,
    );
    if (cap <= 0) return { ok: false, reason: "the document decompresses to more than the size limit" };
    const out = boundedInflate(buf.subarray(start, end), cap);
    if (!out.ok) {
      return {
        ok: false,
        reason: out.reason === "too_large" ? "a stream decompresses to more than the size limit" : "a stream could not be decompressed",
      };
    }
    total += out.bytes.length;
  }
  return { ok: true, streams, decodedBytes: total };
}

// ------------------------------------------------------------------ text-layer quality

/**
 * Whether extracted text reads like language rather than glyph ids or mojibake (a PDF whose
 * fonts have no usable Unicode mapping yields shifted or private-use characters). Quote checks
 * against such text would fail for every true quote, so it is not stored.
 */
export function assessTextLayer(text: string): { reliable: boolean; reason: string | null } {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 40) return { reliable: false, reason: "too little text" };
  const chars = [...t];
  const bad = chars.filter((c) => /[\ufffd\ue000-\uf8ff\u0000-\u0008\u000E-\u001F]/.test(c)).length;
  if (bad / chars.length > 0.05) return { reliable: false, reason: "unmapped glyphs" };
  const letters = chars.filter((c) => /\p{L}/u.test(c)).length;
  // Tables of figures are mostly digits; text with almost no letters is still suspicious.
  if (letters / chars.length < 0.2) return { reliable: false, reason: "few letters" };
  const words = t.split(" ").filter(Boolean);
  // Scripts written without spaces (Chinese, Japanese, Thai) are not judged by word breaks.
  const unspaced = chars.filter((c) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u.test(c)).length;
  if (unspaced / chars.length < 0.3) {
    const spaces = words.length - 1;
    if (t.length >= 60 && spaces / chars.length < 0.04) return { reliable: false, reason: "no word breaks" };
    const longChars = words.filter((w) => w.length > 30 && !/^(https?:|www\.)/i.test(w)).reduce((n, w) => n + w.length, 0);
    if (longChars / chars.length > 0.4) return { reliable: false, reason: "run-together words" };
  }
  // Latin-script text: real words carry vowels; shifted glyph ids mostly do not land on them.
  const latinWords = words.map((w) => w.replace(/[^A-Za-z\u00c0-\u024f]/g, "")).filter((w) => w.length >= 3);
  if (latinWords.length >= 8) {
    const voweled = latinWords.filter((w) => /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿ]/i.test(w)).length;
    if (voweled / latinWords.length < 0.6) return { reliable: false, reason: "not readable words" };
  }
  return { reliable: true, reason: null };
}

// ------------------------------------------------------------------ PDF (text layer)

const PDF_NO_TEXT = "Little or no selectable text was found (likely a scanned PDF); the AI reader reads the pages directly.";
const PDF_UNRELIABLE = "The PDF has no reliable text layer (its fonts do not map to readable characters); the AI reader reads the pages directly and quotes from it cannot be checked mechanically.";

export async function extractPdfText(buf: Buffer, limits = PDF_LIMITS): Promise<Extracted> {
  const raw = buf.toString("latin1", 0, Math.min(buf.length, 4_000_000));
  const declaredPages = (raw.match(/\/Type\s*\/Page(?!s)\b/g) ?? []).length || undefined;
  const scan = scanPdfStreams(buf, limits);
  if (!scan.ok) {
    return finish("", {
      method: "pdf-text-layer",
      pages: declaredPages,
      textLayer: "unreliable",
      warnings: [`The text layer was not read because ${scan.reason}; the AI reader reads the pages directly and quotes from it cannot be checked mechanically.`],
    });
  }

  let pages = declaredPages;
  const parts: string[] = [];
  const warnings: string[] = [];
  try {
    const { getDocumentProxy } = await import("unpdf");
    // A copy: pdf.js may take ownership of (transfer) the bytes it is given.
    const pdf = await getDocumentProxy(new Uint8Array(buf), {
      disableFontFace: true,
      enableXfa: false,
      maxImageSize: 16 * MiB,
      useSystemFonts: false,
      stopAtErrors: false,
      verbosity: 0,
    });
    try {
      pages = pdf.numPages;
      const n = Math.min(pdf.numPages, limits.maxPages);
      let chars = 0;
      for (let i = 1; i <= n && chars <= MAX_EXTRACTED_CHARS; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        let s = "";
        for (const item of content.items) {
          if (!("str" in item)) continue;
          s += item.str + (item.hasEOL ? "\n" : "");
        }
        page.cleanup();
        parts.push(s);
        chars += s.length;
      }
      if (pdf.numPages > n) warnings.push(`Only the first ${n} pages were read.`);
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch {
    return finish("", {
      method: "pdf-text-layer",
      pages,
      textLayer: "unreliable",
      warnings: ["The PDF could not be parsed; the AI reader reads the pages directly and quotes from it cannot be checked mechanically."],
    });
  }

  const text = parts.join("\n\n").replace(/[^\S\n]{2,}/g, " ");
  const printable = text.replace(/[^\x20-\x7E\n\u00a0-\uffff]/g, "");
  if (printable.trim().length < 40) {
    return finish("", { method: "pdf-text-layer", pages, textLayer: "missing", warnings: [PDF_NO_TEXT, ...warnings] });
  }
  const quality = assessTextLayer(printable);
  if (!quality.reliable) {
    return finish("", { method: "pdf-text-layer", pages, textLayer: "unreliable", warnings: [PDF_UNRELIABLE, ...warnings] });
  }
  return finish(printable, { method: "pdf-text-layer", pages, textLayer: "reliable", warnings: warnings.length ? warnings : undefined });
}

// ------------------------------------------------------------------ ZIP containers (DOCX, XLSX)

export type ZipScan = { ok: true; entries: number; uncompressedBytes: number } | { ok: false; reason: string };

/**
 * Read a ZIP's central directory and inflate every entry under limits (output discarded), so
 * the real decompressed size is known before mammoth / read-excel-file inflate anything. The
 * declared sizes are attacker-controlled, so they are checked against the actual output.
 */
export function scanZip(buf: Buffer, limits = ZIP_LIMITS): ZipScan {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: "it is not a valid Office file (no ZIP directory)" };
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) return { ok: false, reason: "it uses ZIP64, which is not supported for sources" };
  if (count > limits.maxEntries) return { ok: false, reason: `it has more than ${limits.maxEntries.toLocaleString("en-US")} parts` };
  let total = 0;
  try {
    for (let n = 0; n < count; n++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return { ok: false, reason: "its ZIP directory is damaged" };
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const usize = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const local = buf.readUInt32LE(p + 42);
      p += 46 + nameLen + extraLen + commentLen;
      if (flags & 0x1) return { ok: false, reason: "it is encrypted" };
      if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) return { ok: false, reason: "it uses ZIP64, which is not supported for sources" };
      if (usize > limits.maxEntryBytes) return { ok: false, reason: "one of its parts is larger than the size limit when decompressed" };
      if (total + usize > limits.maxTotalBytes) return { ok: false, reason: "it is larger than the size limit when decompressed" };
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return { ok: false, reason: "its ZIP entries are damaged" };
      const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(dataStart, dataStart + csize);
      let actual: number;
      if (method === 0) actual = data.length;
      else if (method === 8) {
        try {
          // One byte over the declared size proves the header lies.
          actual = inflateRawSync(data, { maxOutputLength: Math.max(1, Math.min(usize + 1, limits.maxEntryBytes, limits.maxTotalBytes - total)), finishFlush: zlibConstants.Z_SYNC_FLUSH }).length;
        } catch (err) {
          return { ok: false, reason: isTooLarge(err) ? "it decompresses to more than its declared size" : "one of its parts could not be decompressed" };
        }
      } else return { ok: false, reason: `it uses an unsupported compression method (${method})` };
      if (actual > usize) return { ok: false, reason: "it decompresses to more than its declared size" };
      if (actual > limits.ratioFloorBytes && actual / Math.max(1, data.length) > limits.maxRatio) {
        return { ok: false, reason: "one of its parts is compressed more than a real document would be (possible ZIP bomb)" };
      }
      total += actual;
    }
  } catch {
    return { ok: false, reason: "its ZIP directory is damaged" };
  }
  return { ok: true, entries: count, uncompressedBytes: total };
}

function assertZipSafe(buf: Buffer, kind: string) {
  const scan = scanZip(buf);
  if (!scan.ok) throw new ExtractionRefusedError(`This ${kind} file cannot be read safely: ${scan.reason}.`);
}

// ------------------------------------------------------------------ images

export function imageDimensions(buf: Buffer, contentType: string): { width?: number; height?: number } {
  try {
    if (contentType === "image/png" && buf.length > 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (contentType === "image/gif" && buf.length > 10) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (contentType === "image/jpeg") {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return {};
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    /* unreadable header */
  }
  return {};
}

// ------------------------------------------------------------------ transcripts / text

/** WebVTT / SRT → speaker text without cue numbers and timestamps. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/^WEBVTT.*$/m, "")
    .split(/\r?\n/)
    .filter((l) => !/^\d+$/.test(l.trim()) && !/-->/.test(l) && !/^(NOTE|STYLE|REGION)\b/.test(l.trim()))
    .join("\n")
    .replace(/<\/?v[^>]*>/g, "")
    .replace(/\n{3,}/g, "\n\n");
}

function sheetToMarkdown(name: string, rows: unknown[][]): string {
  const cells = rows
    .filter((r) => r.some((c) => c !== null && c !== ""))
    .slice(0, 2000)
    .map((r) =>
      r.map((c) => {
        if (c === null || c === undefined) return "";
        if (c instanceof Date) return c.toISOString().slice(0, 10);
        return String(c).replace(/\|/g, "\\|").replace(/\n/g, " ");
      }),
    );
  if (cells.length === 0) return `## Sheet: ${name}\n\n(empty)`;
  const width = Math.min(40, Math.max(...cells.map((r) => r.length)));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
  const [head, ...body] = cells;
  return [
    `## Sheet: ${name}`,
    "",
    `| ${pad(head).join(" | ")} |`,
    `| ${Array.from({ length: width }, () => "---").join(" | ")} |`,
    ...body.map((r) => `| ${pad(r).join(" | ")} |`),
  ].join("\n");
}

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Content types whose extraction decompresses or parses an untrusted container. */
export function needsIsolation(contentType: string): boolean {
  return contentType === "application/pdf" || contentType === DOCX_TYPE || contentType === XLSX_TYPE;
}

export async function extractText(buf: Buffer, contentType: string, filename = ""): Promise<Extracted> {
  if (contentType === "application/pdf") return extractPdfText(buf);
  if (contentType === DOCX_TYPE) {
    assertZipSafe(buf, "Word");
    const mammoth = (await import("mammoth")).default;
    const res = await mammoth.extractRawText({ buffer: buf });
    const warnings = res.messages.filter((m) => m.type === "warning").map((m) => m.message).slice(0, 5);
    return finish(res.value, { method: "docx-mammoth", warnings: warnings.length ? warnings : undefined });
  }
  if (contentType === XLSX_TYPE) {
    assertZipSafe(buf, "Excel");
    const { default: readXlsxFile } = await import("read-excel-file/node");
    const sheets = await readXlsxFile(buf);
    const md = sheets.map((s) => sheetToMarkdown(s.sheet, s.data as unknown[][])).join("\n\n");
    return finish(md, { method: "xlsx-tables", sheets: sheets.map((s) => s.sheet) });
  }
  if (contentType.startsWith("image/")) {
    return finish("", { method: "image", textLayer: "missing", ...imageDimensions(buf, contentType), warnings: ["Images have no text layer; the AI reader looks at the image itself."] });
  }
  const text = buf.toString("utf8");
  const isTranscript = contentType === "text/vtt" || /\.(vtt|srt)$/i.test(filename) || /-->\s*\d/.test(text.slice(0, 2000));
  return finish(isTranscript ? cleanTranscript(text) : text, { method: isTranscript ? "transcript" : "text" });
}
