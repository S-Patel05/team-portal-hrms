import "server-only";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "../env";
import type { StorageDriver } from "./types";

function safeKey(key: string): string {
  if (!/^[a-z0-9/_-]+$/i.test(key) || key.includes("..")) throw new Error("Invalid storage key");
  return key;
}

export class LocalDriver implements StorageDriver {
  readonly name = "local" as const;
  constructor(private readonly root: string) {}
  private p(key: string) {
    return path.resolve(this.root, safeKey(key));
  }
  async put(key: string, body: Buffer) {
    const file = this.p(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, { flag: "wx", mode: 0o600 });
  }
  async get(key: string) {
    const file = this.p(key);
    const s = await stat(file);
    return { body: createReadStream(file), size: s.size };
  }
  async delete(key: string) {
    await rm(this.p(key), { force: true });
  }
  async exists(key: string) {
    return stat(this.p(key)).then(
      () => true,
      () => false,
    );
  }
}

export class S3Driver implements StorageDriver {
  readonly name = "s3" as const;
  private client: S3Client;
  constructor(private readonly bucket: string) {
    const e = env();
    this.client = new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      credentials: e.S3_ACCESS_KEY_ID ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY ?? "" } : undefined,
    });
  }
  async put(key: string, body: Buffer, opts: { contentType: string }) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: safeKey(key), Body: body, ContentType: opts.contentType }));
  }
  async get(key: string) {
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
    if (!out.Body) throw new Error("Empty object");
    return { body: out.Body as Readable, size: Number(out.ContentLength ?? 0) };
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
  }
  async exists(key: string) {
    return this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })).then(
      () => true,
      () => false,
    );
  }
}

let cached: StorageDriver | null = null;
export function storageDriver(): StorageDriver {
  if (cached) return cached;
  const e = env();
  cached = e.STORAGE_DRIVER === "s3" ? new S3Driver(e.S3_BUCKET) : new LocalDriver(path.resolve(/*turbopackIgnore: true*/ process.cwd(), e.STORAGE_LOCAL_DIR));
  return cached;
}
