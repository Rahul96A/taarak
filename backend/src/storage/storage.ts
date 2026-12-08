import { mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Config } from '../config.js';

/** Private object storage. Nothing here is ever publicly addressable: the API streams bytes after access checks. */
export interface ReportStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  deletePrefix(prefix: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9/_.-]+$/;
function checkKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes('..')) throw new Error('invalid storage key');
}

export class LocalStorage implements ReportStorage {
  private readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  private path(key: string): string {
    checkKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('invalid storage key');
    return p;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(`${p}.tmp`, data, { mode: 0o600 });
    await rename(`${p}.tmp`, p);
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch {
      return null;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    checkKey(prefix);
    await rm(this.path(prefix.replace(/\/$/, '')), { recursive: true, force: true });
  }
}

export class GcsStorage implements ReportStorage {
  private bucketPromise: Promise<import('@google-cloud/storage').Bucket>;

  constructor(bucketName: string) {
    this.bucketPromise = import('@google-cloud/storage').then(({ Storage }) => new Storage().bucket(bucketName));
  }

  async put(key: string, data: Buffer): Promise<void> {
    checkKey(key);
    const b = await this.bucketPromise;
    await b.file(key).save(data, { contentType: 'application/pdf', resumable: false, metadata: { cacheControl: 'private, no-store' } });
  }

  async get(key: string): Promise<Buffer | null> {
    checkKey(key);
    const b = await this.bucketPromise;
    try {
      const [buf] = await b.file(key).download();
      return buf;
    } catch (e) {
      if ((e as { code?: number }).code === 404) return null;
      throw e;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    checkKey(prefix);
    const b = await this.bucketPromise;
    await b.deleteFiles({ prefix, force: true });
  }
}

/** Azure Blob Storage. The container must have public access disabled (the default). */
export class AzureBlobStorage implements ReportStorage {
  private containerPromise: Promise<import('@azure/storage-blob').ContainerClient>;

  constructor(connectionString: string, containerName: string) {
    this.containerPromise = import('@azure/storage-blob').then(({ BlobServiceClient }) =>
      BlobServiceClient.fromConnectionString(connectionString).getContainerClient(containerName),
    );
  }

  async put(key: string, data: Buffer): Promise<void> {
    checkKey(key);
    const c = await this.containerPromise;
    await c.getBlockBlobClient(key).uploadData(data, {
      blobHTTPHeaders: { blobContentType: 'application/pdf', blobCacheControl: 'private, no-store' },
    });
  }

  async get(key: string): Promise<Buffer | null> {
    checkKey(key);
    const c = await this.containerPromise;
    try {
      return await c.getBlockBlobClient(key).downloadToBuffer();
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return null;
      throw e;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    checkKey(prefix);
    const c = await this.containerPromise;
    for await (const blob of c.listBlobsFlat({ prefix })) {
      await c.deleteBlob(blob.name, { deleteSnapshots: 'include' });
    }
  }
}

export function createStorage(cfg: Config): ReportStorage {
  if (cfg.STORAGE_MODE === 'azure') {
    if (!cfg.AZURE_STORAGE_CONNECTION_STRING) throw new Error('AZURE_STORAGE_CONNECTION_STRING is required');
    return new AzureBlobStorage(cfg.AZURE_STORAGE_CONNECTION_STRING, cfg.AZURE_STORAGE_CONTAINER);
  }
  if (cfg.STORAGE_MODE === 'gcs') {
    if (!cfg.GCS_BUCKET) throw new Error('GCS_BUCKET is required');
    return new GcsStorage(cfg.GCS_BUCKET);
  }
  return new LocalStorage(cfg.STORAGE_LOCAL_DIR);
}
