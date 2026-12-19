/**
 * Dependency-free inspector for PDFs produced by Chrome/Skia (classic xref table, uncompressed
 * object dictionaries, Flate-compressed content streams only). Used for:
 *   - two-pass TOC: map each named destination (= element id that is a link target) to its 1-based page
 *   - post-render self-checks: page count, tagged flag, outline count, embedded fonts
 *
 * Originally a standalone PDF kit module; the repo adds `type3Fonts` and `pageBoxes`.
 *
 * Not a general PDF parser: it refuses (throws) on xref streams / object streams, which Chrome does not
 * emit as of Chrome 157. If a future Chrome switches to object streams, swap this for `unpdf`/`pdfjs-dist`.
 */

export interface PdfFacts {
  pages: number;
  /** named destination -> 1-based page number */
  dests: Map<string, number>;
  tagged: boolean;
  outlineCount: number;
  /** BaseFont names of embedded fonts (subset prefix stripped), deduplicated */
  embeddedFonts: string[];
  /** BaseFont names of fonts that are referenced but not embedded */
  nonEmbeddedFonts: string[];
  /**
   * Type 3 fonts (glyph procedures). Chrome writes these for VARIABLE fonts; a document built with the static
   * print set must have none (PDF-PIPELINE §6). Added for the repo; not in the kit.
   */
  type3Fonts: number;
  /** Page box of every page in order (points), from /MediaBox (inherited from the page tree when absent). */
  pageBoxes: { width: number; height: number }[];
}

export class PdfInspectError extends Error {}

function decodeName(n: string): string {
  return n.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function decodeLiteralString(s: string): string {
  // (…) literal string with escapes; Chrome writes dest keys as names, but be tolerant.
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e: string) => {
    const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
    return map[e] ?? String.fromCharCode(parseInt(e, 8));
  });
}

export function inspectPdf(bytes: Uint8Array): PdfFacts {
  const s = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  if (!s.startsWith("%PDF")) throw new PdfInspectError("not a PDF");

  // --- xref table -> object offsets
  const sx = s.lastIndexOf("startxref");
  const xrefOffset = Number(/startxref\s+(\d+)/.exec(s.slice(sx))?.[1]);
  if (!Number.isFinite(xrefOffset) || !s.startsWith("xref", xrefOffset)) {
    throw new PdfInspectError("PDF uses an xref stream (unsupported by this inspector)");
  }
  const offsets = new Map<number, number>();
  const xrefRe = /(\d+)\s+(\d+)\s*\r?\n/y;
  let pos = xrefOffset + 4;
  while (true) {
    while (/\s/.test(s[pos])) pos++;
    xrefRe.lastIndex = pos;
    const sub = xrefRe.exec(s);
    if (!sub) break;
    const start = Number(sub[1]);
    const count = Number(sub[2]);
    pos = xrefRe.lastIndex;
    for (let i = 0; i < count; i++) {
      const line = s.slice(pos, pos + 20);
      const off = Number(line.slice(0, 10));
      if (line[17] === "n") offsets.set(start + i, off);
      pos += 20;
    }
  }

  const cache = new Map<number, string>();
  const obj = (n: number): string => {
    const hit = cache.get(n);
    if (hit !== undefined) return hit;
    const off = offsets.get(n);
    if (off === undefined) throw new PdfInspectError(`object ${n} not in xref`);
    const streamAt = s.indexOf("stream", off);
    const endAt = s.indexOf("endobj", off);
    const body = s.slice(s.indexOf("obj", off) + 3, streamAt !== -1 && streamAt < endAt ? streamAt : endAt);
    cache.set(n, body);
    return body;
  };
  const ref = (dict: string, key: string): number | null => {
    const m = new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`).exec(dict);
    return m ? Number(m[1]) : null;
  };
  if (s.includes("/ObjStm")) throw new PdfInspectError("PDF uses object streams (unsupported by this inspector)");

  const trailer = s.slice(s.lastIndexOf("trailer"));
  const rootN = ref(trailer, "Root");
  if (rootN === null) throw new PdfInspectError("no /Root");
  const root = obj(rootN);

  // --- page order (recursive /Pages tree)
  const pageOrder: number[] = [];
  const pageBoxes: { width: number; height: number }[] = [];
  const mediaBox = (d: string): { width: number; height: number } | null => {
    const m = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(d);
    return m ? { width: Number(m[3]) - Number(m[1]), height: Number(m[4]) - Number(m[2]) } : null;
  };
  const walk = (n: number, depth = 0, inherited: { width: number; height: number } | null = null) => {
    if (depth > 32) throw new PdfInspectError("page tree too deep");
    const d = obj(n);
    const box = mediaBox(d) ?? inherited;
    if (/\/Type\s*\/Pages\b/.test(d)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(d)?.[1] ?? "";
      for (const k of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(Number(k[1]), depth + 1, box);
    } else {
      pageOrder.push(n);
      pageBoxes.push(box ?? { width: 0, height: 0 });
    }
  };
  const pagesN = ref(root, "Pages");
  if (pagesN === null) throw new PdfInspectError("no /Pages");
  walk(pagesN);
  const pageIndex = new Map(pageOrder.map((n, i) => [n, i + 1]));

  // --- named destinations: /Dests dict (Chrome) or /Names << /Dests name-tree >> (other producers)
  const dests = new Map<string, number>();
  const addPair = (key: string, arr: string) => {
    const pn = /^\s*\[?\s*(\d+)\s+0\s+R/.exec(arr);
    if (pn) {
      const page = pageIndex.get(Number(pn[1]));
      if (page) dests.set(key, page);
    }
  };
  const destsN = ref(root, "Dests");
  if (destsN !== null) {
    const d = obj(destsN);
    for (const m of d.matchAll(/\/([^\s/\[\]<>()]+)\s*(\[[^\]]*\])/g)) addPair(decodeName(m[1]), m[2]);
  }
  const namesN = ref(root, "Names");
  if (namesN !== null) {
    const walkTree = (n: number, depth = 0) => {
      if (depth > 32) return;
      const d = obj(n);
      const names = /\/Names\s*\[([^]*)\]/.exec(d)?.[1];
      if (names) for (const m of names.matchAll(/\(((?:\\.|[^\\)])*)\)\s*(\[[^\]]*\]|\d+\s+0\s+R)/g)) {
        let arr = m[2];
        const indirect = /^(\d+)\s+0\s+R$/.exec(arr);
        if (indirect) arr = obj(Number(indirect[1]));
        addPair(decodeLiteralString(m[1]), arr.replace(/^[^[]*/, ""));
      }
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(d)?.[1];
      if (kids) for (const k of kids.matchAll(/(\d+)\s+0\s+R/g)) walkTree(Number(k[1]), depth + 1);
    };
    const nd = ref(obj(namesN), "Dests");
    if (nd !== null) walkTree(nd);
  }

  // --- outline + tagged
  const outlinesN = ref(root, "Outlines");
  let outlineCount = 0;
  if (outlinesN !== null) {
    // count every outline item reachable via /First and /Next
    const seen = new Set<number>();
    const visit = (n: number | null) => {
      while (n !== null && !seen.has(n)) {
        seen.add(n);
        const d = obj(n);
        outlineCount++;
        visit(ref(d, "First"));
        n = ref(d, "Next");
      }
    };
    visit(ref(obj(outlinesN), "First"));
  }
  const tagged = /\/MarkInfo\s*<<[^>]*\/Marked\s+true/.test(root) && /\/StructTreeRoot\s+\d+\s+0\s+R/.test(root);

  // --- fonts
  const embedded = new Set<string>();
  const nonEmbedded = new Set<string>();
  let type3Fonts = 0;
  for (const [n] of offsets) {
    const d = obj(n);
    if (/\/Type\s*\/Font\b/.test(d) && /\/Subtype\s*\/Type3\b/.test(d)) type3Fonts++;
    if (!/\/Type\s*\/FontDescriptor/.test(d)) continue;
    const name = /\/FontName\s*\/([^\s/<>\[\]]+)/.exec(d)?.[1] ?? "?";
    const clean = decodeName(name).replace(/^[A-Z]{6}\+/, "");
    if (/\/FontFile[23]?\s+\d+\s+0\s+R/.test(d)) embedded.add(clean);
    else nonEmbedded.add(clean);
  }

  return {
    pages: pageOrder.length,
    dests,
    tagged,
    outlineCount,
    embeddedFonts: [...embedded].sort(),
    nonEmbeddedFonts: [...nonEmbedded].sort(),
    type3Fonts,
    pageBoxes,
  };
}
