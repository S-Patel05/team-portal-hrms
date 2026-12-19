/**
 * Minimal, valid PDFs for extraction tests (real xref table, Helvetica base-14 font), plus
 * hostile variants: decompression bombs and fonts without a Unicode mapping.
 */
import { deflateRawSync, deflateSync } from "node:zlib";

type Obj = { body: string; stream?: Buffer };

export function buildPdf(objects: Obj[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let pos = parts[0].length;
  objects.forEach((o, i) => {
    offsets.push(pos);
    const head = o.stream
      ? Buffer.from(`${i + 1} 0 obj\n${o.body.replace(/>>\s*$/, ` /Length ${o.stream.length} >>`)}\nstream\n`, "latin1")
      : Buffer.from(`${i + 1} 0 obj\n${o.body}\n`, "latin1");
    const tail = Buffer.from(o.stream ? "\nendstream\nendobj\n" : "endobj\n", "latin1");
    const chunk = o.stream ? Buffer.concat([head, o.stream, tail]) : Buffer.concat([head, tail]);
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n", ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

/** One page whose content stream is `content` (FlateDecode), Helvetica as /F1. */
export function textPdf(content: string, opts: { compress?: boolean } = {}): Buffer {
  const raw = Buffer.from(content, "latin1");
  const compress = opts.compress ?? true;
  return buildPdf([
    { body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    { body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>" },
    { body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" },
    { body: compress ? "<< /Filter /FlateDecode >>" : "<< >>", stream: compress ? deflateSync(raw) : raw },
  ]);
}

/** A PDF whose page content stream inflates to `inflatedMiB` MiB of zeros (a compression bomb). */
export function bombPdf(inflatedMiB: number, opts: { labelAsImage?: boolean } = {}): Buffer {
  const chunk = Buffer.alloc(1024 * 1024);
  const bomb = deflateSync(Buffer.concat(Array.from({ length: inflatedMiB }, () => chunk)), { level: 9 });
  const dict = opts.labelAsImage ? "<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /FlateDecode >>" : "<< /Filter /FlateDecode >>";
  return buildPdf([
    { body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    { body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>" },
    { body: dict, stream: bomb },
  ]);
}

/**
 * A PDF whose font maps glyph ids to text with a shifted encoding and no ToUnicode CMap: the
 * text layer is the Caesar-shifted garbage a glyph-id reader produces.
 */
export function unmappedFontPdf(): Buffer {
  // Chrome/Skia subset fonts number glyphs as char code - 29 and position words instead of
  // writing spaces; read as WinAnsi codes that is "7KHGRFN..." for "The dock...".
  const sentence = "The dock manager must approve every fuel order above five hundred gallons before the pump unlocks for the boat";
  const shifted = [...sentence.replace(/ /g, "")].map((c) => String.fromCharCode(c.charCodeAt(0) - 29)).join("");
  const s = shifted.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  return textPdf(`BT /F1 12 Tf 72 720 Td (${s}) Tj 0 -14 Td (${s}) Tj ET`);
}

/** A ZIP (stored/deflated entries) built by hand, for DOCX/XLSX bomb tests. */
export function buildZip(entries: { name: string; data: Buffer; declaredSize?: number }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = deflateRawSync(e.data, { level: 9 });
    const name = Buffer.from(e.name, "utf8");
    const size = e.declaredSize ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, comp);
    centrals.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
