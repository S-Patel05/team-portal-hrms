/**
 * Child-process entry for isolated source extraction (see extract-isolated.ts). Receives one
 * file over IPC, extracts it with the bounded extractors and replies once. Runs with a capped
 * V8 heap, so a parser blow-up kills only this process, never the shared worker.
 */
import { ExtractionRefusedError, extractText } from "./extract";

interface Request {
  data: Uint8Array;
  contentType: string;
  filename: string;
}

process.once("message", (msg: Request) => {
  void (async () => {
    let reply: unknown;
    try {
      const buf = Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength);
      reply = { ok: true, result: await extractText(buf, msg.contentType, msg.filename) };
    } catch (err) {
      reply = { ok: false, refused: err instanceof ExtractionRefusedError, message: err instanceof ExtractionRefusedError ? err.message : "extraction failed" };
    }
    process.send?.(reply, () => process.exit(0));
  })();
});
