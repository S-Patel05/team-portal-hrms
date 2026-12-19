import "server-only";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { logger } from "@/platform/logger";
import { ExtractionRefusedError, extractText, type Extracted } from "./extract";

/**
 * Worker-side isolation for untrusted file extraction (PDF, DOCX, XLSX). The bounded
 * extractors already refuse decompression bombs; this is the second wall: the parse runs in a
 * child process with a capped V8 heap, a wall-clock timeout and no secrets in its environment,
 * and at most two run at once. If a hostile file still blows up a parser, only the child dies.
 */

export const ISOLATION_LIMITS = { timeoutMs: 60_000, maxOldSpaceMb: 512, concurrency: 2 };

const CHILD_ENTRY = fileURLToPath(new URL("./extract-child.ts", import.meta.url));

let active = 0;
const waiting: (() => void)[] = [];
async function acquire(limit: number): Promise<() => void> {
  if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  return () => {
    active--;
    waiting.shift()?.();
  };
}

/** The worker's loader flags (tsx, module hooks) without anything that loads env files or debuggers. */
export function childExecArgv(execArgv: readonly string[], maxOldSpaceMb: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < execArgv.length; i++) {
    const a = execArgv[i];
    if (a === "--env-file" || a === "--env-file-if-exists") {
      i++; // the value is the next argument
      continue;
    }
    if (a.startsWith("--max-old-space-size") || a.startsWith("--inspect") || a.startsWith("--env-file")) continue;
    out.push(a);
  }
  if (!out.some((a) => /tsx/.test(a))) out.push("--import", "tsx");
  out.push(`--max-old-space-size=${maxOldSpaceMb}`);
  return out;
}

type ChildReply = { ok: true; result: Extracted } | { ok: false; refused: boolean; message: string };

class SpawnError extends Error {}

function runChild(buf: Buffer, contentType: string, filename: string, limits: typeof ISOLATION_LIMITS): Promise<Extracted> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let spawned = false;
    const child = fork(CHILD_ENTRY, [], {
      execArgv: childExecArgv(process.execArgv, limits.maxOldSpaceMb),
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      // No secrets: the parser needs nothing from the worker's environment.
      env: { PATH: process.env.PATH ?? "", NODE_ENV: process.env.NODE_ENV ?? "production", TMPDIR: process.env.TMPDIR ?? "/tmp", LOG_LEVEL: "silent" },
    });
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(new ExtractionRefusedError(`Reading this file took longer than ${Math.round(limits.timeoutMs / 1000)} seconds, so it was stopped.`))),
      limits.timeoutMs,
    );
    child.once("spawn", () => {
      spawned = true;
      child.send({ data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType, filename });
    });
    child.once("message", (msg: ChildReply) => {
      done(() => {
        if (msg.ok) resolve(msg.result);
        else if (msg.refused) reject(new ExtractionRefusedError(msg.message));
        else reject(new ExtractionRefusedError("This file could not be read."));
      });
    });
    child.once("error", (err) => done(() => reject(spawned ? new ExtractionRefusedError("This file could not be read.") : new SpawnError(err.message))));
    // Exiting without a reply means the parser crashed, almost always the heap cap.
    // (Deferred briefly so a reply already in the IPC pipe is handled first.)
    child.once("exit", () => {
      setTimeout(() => done(() => reject(new ExtractionRefusedError("Reading this file needed more memory than allowed, so it was stopped."))), 100);
    });
  });
}

/**
 * Extract text from an untrusted stored file in an isolated child process. Throws
 * `ExtractionRefusedError` (user-safe message) when the file is refused, too slow or too big.
 */
export async function extractTextIsolated(buf: Buffer, contentType: string, filename: string, limits = ISOLATION_LIMITS): Promise<Extracted> {
  const release = await acquire(limits.concurrency);
  try {
    return await runChild(buf, contentType, filename, limits);
  } catch (err) {
    if (!(err instanceof SpawnError)) throw err;
    // The child could not start at all (process limits, missing runtime): the bounded
    // in-process extractors still refuse decompression bombs.
    logger.warn({ err: err.message }, "isolated extraction unavailable; extracting in-process");
    return extractText(buf, contentType, filename);
  } finally {
    release();
  }
}
