/**
 * PDF metadata (DOC-STYLE D4: the full content hash is in the PDF metadata). The export appends an incremental
 * update with a new Info dictionary; the rendered bytes are kept as they are.
 */
import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { withPdfInfo } from "@/modules/exports/pdf-metadata";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

/** A minimal classic-xref PDF (one empty page). */
function tinyPdf(): Buffer {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>", "<< /Title (Old) >>"];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<</Size ${objs.length + 1}\n/Root 1 0 R\n/Info 4 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

const decodeHex = (hex: string) => Buffer.from(hex, "hex").subarray(2).swap16().toString("utf16le");
const HASH = "94205247a573e1c4fcfacc382196a4f7d6db9cd937604d9b560d16920bb84868";
const info = { title: "DOC-PRP-SHTABLP1 TableTop v2", author: "Example Co", subject: "Proposal — Saffron House · Client copy", keywords: `DOC-PRP-SHTABLP1 v1 · Baseline 1 ${HASH}` };

function lastInfo(pdf: Buffer): Record<string, string> {
  const s = pdf.toString("latin1");
  const startxref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s)![1]);
  expect(s.slice(startxref, startxref + 4)).toBe("xref");
  const trailer = s.slice(s.lastIndexOf("trailer"));
  const infoNo = /\/Info\s+(\d+)\s+0\s+R/.exec(trailer)![1];
  const entry = new RegExp(`xref\\n${infoNo} 1\\n(\\d{10}) 00000 n`).exec(s.slice(startxref))!;
  const at = Number(entry[1]);
  expect(s.slice(at, at + `${infoNo} 0 obj`.length)).toBe(`${infoNo} 0 obj`);
  const dict = s.slice(at, s.indexOf("endobj", at));
  const out: Record<string, string> = {};
  for (const m of dict.matchAll(/\/(Title|Author|Subject|Keywords)\s+<([0-9A-F]+)>/g)) out[m[1]] = decodeHex(m[2]);
  return out;
}

describe("PDF document information", () => {
  it("appends an Info dictionary carrying the full content hash, leaving the original bytes untouched", () => {
    const src = tinyPdf();
    const out = withPdfInfo(src, info);
    expect(out.subarray(0, src.length).equals(src)).toBe(true);
    const got = lastInfo(out);
    expect(got).toEqual({ Title: info.title, Author: info.author, Subject: info.subject, Keywords: info.keywords });
    expect(got.Keywords).toContain(HASH);
    // the new trailer keeps the catalogue and chains to the previous section
    const trailer = out.toString("latin1").slice(out.toString("latin1").lastIndexOf("trailer"));
    expect(trailer).toMatch(/\/Root 1 0 R/);
    expect(trailer).toMatch(/\/Size 6/);
    expect(trailer).toMatch(/\/Prev \d+/);
  });

  it("leaves a PDF it cannot safely update unchanged (xref stream, encrypted, garbage)", () => {
    const xrefStream = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n9\n%%EOF", "latin1");
    expect(withPdfInfo(xrefStream, info)).toBe(xrefStream);
    const enc = Buffer.from(tinyPdf().toString("latin1").replace("/Info 4 0 R>>", "/Info 4 0 R /Encrypt 9 0 R>>"), "latin1");
    expect(withPdfInfo(enc, info)).toBe(enc);
    const junk = Buffer.from("not a pdf");
    expect(withPdfInfo(junk, info)).toBe(junk);
  });

  describe.runIf(hasChrome)("on a Chrome-rendered PDF", () => {
    afterAll(async () => {
      await (await import("@/modules/render/pdf")).closeRenderer();
    });
    it("is readable as the document information", async () => {
      const { renderDocumentPdf } = await import("@/modules/render/document-pdf");
      const pdf = await renderDocumentPdf("<!doctype html><html><head><title>Old</title></head><body><p>Hello</p></body></html>", { engine: "chrome", pageSize: "letter" });
      const out = withPdfInfo(pdf.bytes, info);
      expect(out.length).toBeGreaterThan(pdf.bytes.length);
      expect(lastInfo(out)).toMatchObject({ Title: info.title, Keywords: info.keywords });
    }, 60_000);
  });
});
