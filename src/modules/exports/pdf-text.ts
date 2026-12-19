/**
 * Text extraction from the PDFs our renderer produces (Chrome/Skia), for the pricing canary
 * on PDF TEXT (PROP-04 extended to exports). Skia embeds subset fonts (Type 3 / Type 0)
 * whose glyph codes mean nothing without the font's /ToUnicode CMap, so a naive "read the
 * Tj strings" pass finds nothing. This decoder:
 *   1. indexes every indirect object (Skia writes no object streams) and inflates streams,
 *   2. parses each font's ToUnicode CMap (bfchar + bfrange, incl. array form),
 *   3. walks each page's content stream tracking `Tf`, and maps every shown code through the
 *      current font's CMap (2-byte codes for Type 0, 1-byte otherwise).
 * Pure; no dependencies. Good enough for search (word order within a line is preserved).
 */
import { inflateSync } from "node:zlib";

interface PdfObject {
  dict: string;
  stream: Buffer | null;
}

function indexObjects(buf: Buffer): Map<number, PdfObject> {
  const s = buf.toString("latin1");
  const out = new Map<number, PdfObject>();
  const re = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    const body = s.slice(start, end);
    const si = body.search(/stream\r?\n/);
    let dict = body;
    let stream: Buffer | null = null;
    if (si >= 0) {
      dict = body.slice(0, si);
      const dataStart = start + si + (body[si + 6] === "\r" ? 8 : 7);
      const dataEnd = s.lastIndexOf("endstream", end);
      let raw = buf.subarray(dataStart, dataEnd);
      // trim trailing EOL before endstream
      while (raw.length && (raw[raw.length - 1] === 0x0a || raw[raw.length - 1] === 0x0d)) raw = raw.subarray(0, raw.length - 1);
      if (/\/FlateDecode/.test(dict)) {
        try {
          stream = inflateSync(raw);
        } catch {
          stream = null;
        }
      } else if (!/\/Filter/.test(dict)) stream = raw;
    }
    out.set(Number(m[1]), { dict, stream });
    re.lastIndex = end;
  }
  return out;
}

function utf16beHex(hex: string): string {
  const h = hex.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  return out;
}

/** ToUnicode CMap → code (as number) → text. */
export function parseToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(p[1], 16), utf16beHex(p[2]));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(p[1], 16);
      const hi = parseInt(p[2], 16);
      if (p[3].startsWith("[")) {
        const items = [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => utf16beHex(x[1]));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const base = p[3].slice(1, -1);
        const first = parseInt(base.slice(-4), 16);
        const prefix = utf16beHex(base.slice(0, -4));
        for (let c = lo; c <= hi && c - lo < 65536; c++) map.set(c, prefix + String.fromCharCode(first + (c - lo)));
      }
    }
  }
  return map;
}

function literalBytes(content: string, start: number): { bytes: number[]; end: number } {
  const bytes: number[] = [];
  let depth = 0;
  let i = start;
  for (; i < content.length; i++) {
    const c = content[i];
    if (c === "\\") {
      const n = content[i + 1];
      const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
      if (n in esc) {
        bytes.push(esc[n]);
        i++;
      } else if (/[0-7]/.test(n)) {
        const oct = /^[0-7]{1,3}/.exec(content.slice(i + 1, i + 4))![0];
        bytes.push(parseInt(oct, 8) & 0xff);
        i += oct.length;
      } else if (n === "\r" || n === "\n") {
        i++;
      }
      continue;
    }
    if (c === "(") {
      depth++;
      if (depth === 1) continue;
    } else if (c === ")") {
      depth--;
      if (depth === 0) break;
    }
    bytes.push(c.charCodeAt(0) & 0xff);
  }
  return { bytes, end: i };
}

function hexBytes(hex: string): number[] {
  const h = hex.replace(/\s+/g, "");
  const out: number[] = [];
  for (let i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2).padEnd(2, "0"), 16));
  return out;
}

interface FontInfo {
  twoByte: boolean;
  map: Map<number, string>;
}

function decode(bytes: number[], font: FontInfo | undefined): string {
  let out = "";
  const step = font?.twoByte ? 2 : 1;
  for (let i = 0; i + step <= bytes.length; i += step) {
    const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    const mapped = font?.map.get(code);
    out += mapped ?? (font && font.map.size ? "" : String.fromCharCode(code));
  }
  return out;
}

function refs(dict: string, key: string): number[] {
  const m = new RegExp(`/${key}\\s*(\\[[^\\]]*\\]|\\d+\\s+0\\s+R)`).exec(dict);
  if (!m) return [];
  return [...m[1].matchAll(/(\d+)\s+0\s+R/g)].map((x) => Number(x[1]));
}

function fontResources(dict: string, objects: Map<number, PdfObject>): Map<string, number> {
  const out = new Map<string, number>();
  let fontDict: string | null = null;
  const inline = /\/Font\s*<<([\s\S]*?)>>/.exec(dict);
  if (inline) fontDict = inline[1];
  else {
    const ref = /\/Font\s+(\d+)\s+0\s+R/.exec(dict);
    if (ref) fontDict = objects.get(Number(ref[1]))?.dict ?? null;
  }
  if (!fontDict) {
    const res = /\/Resources\s+(\d+)\s+0\s+R/.exec(dict);
    if (res) return fontResources(objects.get(Number(res[1]))?.dict ?? "", objects);
    return out;
  }
  for (const m of fontDict.matchAll(/\/([\w.+-]+)\s+(\d+)\s+0\s+R/g)) out.set(m[1], Number(m[2]));
  return out;
}

/** All text shown on all pages, one line per text-positioning operation. */
export function extractRenderedPdfText(buf: Buffer): string {
  const objects = indexObjects(buf);
  const fontCache = new Map<number, FontInfo>();
  const fontInfo = (num: number): FontInfo => {
    const hit = fontCache.get(num);
    if (hit) return hit;
    const o = objects.get(num);
    const twoByte = Boolean(o && /\/Subtype\s*\/Type0/.test(o.dict));
    const tu = o ? refs(o.dict, "ToUnicode")[0] : undefined;
    const cmap = tu ? objects.get(tu)?.stream?.toString("latin1") : undefined;
    const info = { twoByte, map: cmap ? parseToUnicode(cmap) : new Map<number, string>() };
    fontCache.set(num, info);
    return info;
  };
  const lines: string[] = [];
  for (const [, o] of objects) {
    if (!/\/Type\s*\/Page\b(?!s)/.test(o.dict)) continue;
    const fonts = fontResources(o.dict, objects);
    for (const c of refs(o.dict, "Contents")) {
      const stream = objects.get(c)?.stream;
      if (!stream) continue;
      const content = stream.toString("latin1");
      let font: FontInfo | undefined;
      let line = "";
      const pending: number[][] = [];
      let i = 0;
      while (i < content.length) {
        const ch = content[i];
        if (ch === "(") {
          const { bytes, end } = literalBytes(content, i);
          pending.push(bytes);
          i = end + 1;
          continue;
        }
        if (ch === "<" && content[i + 1] !== "<") {
          const end = content.indexOf(">", i);
          pending.push(hexBytes(content.slice(i + 1, end)));
          i = end + 1;
          continue;
        }
        if (ch === "/") {
          const m = /^\/([\w.+-]+)\s+[-\d.]+\s+Tf/.exec(content.slice(i, i + 60));
          if (m) {
            const num = fonts.get(m[1]);
            font = num !== undefined ? fontInfo(num) : undefined;
            i += m[0].length;
            continue;
          }
        }
        const op = /^(Tj|TJ|'|"|Td|TD|T\*|Tm|ET)(?![A-Za-z])/.exec(content.slice(i, i + 3));
        if (op && /[\s\])>]/.test(content[i - 1] ?? " ")) {
          if (op[1] === "Tj" || op[1] === "TJ" || op[1] === "'" || op[1] === '"') {
            line += pending.map((b) => decode(b, font)).join("");
          } else if (op[1] === "ET" && line) {
            lines.push(line);
            line = "";
          }
          pending.length = 0;
          i += op[1].length;
          continue;
        }
        i++;
      }
      if (line) lines.push(line);
    }
  }
  return lines.join("\n");
}
