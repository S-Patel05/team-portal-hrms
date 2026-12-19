/**
 * Tiny dependency-free PDF writer used ONLY by the seed to produce clearly-labelled sample
 * bank confirmations ("SAMPLE — seed data") without launching Chrome for every proof.
 */
function esc(s: string): string {
  return s.replace(/[—–]/g, "-").replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "?");
}

export function samplePdf(title: string, lines: string[]): Buffer {
  const text = [
    "BT",
    "/F1 15 Tf",
    "56 780 Td",
    `(${esc(title)}) Tj`,
    "/F1 10 Tf",
    "0 -26 Td",
    ...lines.flatMap((l) => [`(${esc(l)}) Tj`, "0 -16 Td"]),
    "0 -20 Td",
    "/F1 8 Tf",
    "(SAMPLE DOCUMENT - Team Portal seed data, not a real bank record) Tj",
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
