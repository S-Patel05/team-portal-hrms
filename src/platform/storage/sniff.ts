/** Magic-byte content sniffing (never trust the extension or the browser's MIME type). */
export function sniffContentType(buf: Buffer): string | null {
  const b = buf;
  if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b.subarray(0, 6).toString("ascii").startsWith("GIF8")) return "image/gif";
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return "application/zip"; // docx/xlsx are zip containers
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "application/x-ole-storage";
  // Text heuristics: valid UTF-8 without NUL bytes in the first 4 KB.
  const head = b.subarray(0, 4096);
  if (!head.includes(0)) {
    const text = head.toString("utf8");
    if (!text.includes("�")) return "text/plain";
  }
  return null;
}

const ZIP_TYPES: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const TEXT_TYPES: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  vtt: "text/vtt",
  srt: "text/plain",
  json: "application/json",
};

const BINARY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const ACTIVE_CONTENT = /<\s*(!doctype\s+html|html|script|svg|iframe|object|embed|body|head)\b/i;

/**
 * Resolve the stored content type from sniffed bytes + filename extension. Returns null
 * (rejected) when the extension claims a binary format the bytes do not match, or when
 * "text" is actually HTML/SVG/script (active content must never be stored as a document).
 */
export function resolveContentType(buf: Buffer, filename: string): string | null {
  const sniffed = sniffContentType(buf);
  const ext = filename.includes(".") ? (filename.split(".").pop()?.toLowerCase() ?? "") : "";
  if (BINARY_EXT[ext] && sniffed !== BINARY_EXT[ext]) return null;
  if (ZIP_TYPES[ext] && sniffed !== "application/zip") return null;
  if (sniffed === "application/zip") return ZIP_TYPES[ext] ?? "application/zip";
  if (sniffed === "text/plain") {
    if (ACTIVE_CONTENT.test(buf.subarray(0, 4096).toString("utf8"))) return null;
    return TEXT_TYPES[ext] ?? "text/plain";
  }
  return sniffed;
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const DOCUMENT_TYPES = ["application/pdf", ...IMAGE_TYPES, ZIP_TYPES.docx, ZIP_TYPES.xlsx, "text/plain", "text/markdown", "text/csv"];
