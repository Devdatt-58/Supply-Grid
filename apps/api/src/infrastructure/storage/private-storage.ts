import { createHash } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { fileLimits } from '@supplygrid/contracts';
import type { StorageConfiguration } from './storage-config';

type ObjectIdentity = { key: string; bytes: number; sha256: string };

export function csvDigest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export class InvalidStoredCsv extends Error {}

export class PrivateStorage {
  private readonly client: S3Client;

  constructor(private readonly config: StorageConfiguration) {
    this.client = new S3Client({ region: config.region, endpoint: config.endpoint, forcePathStyle: Boolean(config.endpoint),
      credentials: config.credentials, maxAttempts: 2, requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED' });
  }

  close() { this.client.destroy(); }

  async put(identity: ObjectIdentity, bytes: Buffer) {
    if (identity.bytes !== bytes.length || bytes.length > fileLimits.exportBytes || identity.sha256 !== csvDigest(bytes)) {
      throw new InvalidStoredCsv('File contents fail integrity verification.');
    }
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.config.bucket, Key: identity.key, Body: bytes,
        ContentType: 'text/csv', ContentLength: bytes.length, ChecksumSHA256: Buffer.from(identity.sha256,'hex').toString('base64'),
        CacheControl: 'private, no-store', IfNoneMatch: '*' }), { abortSignal: AbortSignal.timeout(8_000) });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'PreconditionFailed') throw error;
      await this.get(identity);
    }
  }

  async get(identity: ObjectIdentity) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: identity.key }),
      { abortSignal: AbortSignal.timeout(8_000) });
    if (!result.Body || !(Symbol.asyncIterator in result.Body)) throw new InvalidStoredCsv('File stream is unavailable.');
    const stream = result.Body as AsyncIterable<Uint8Array> & { destroy?: () => void };
    if (result.ContentLength !== identity.bytes || result.ContentType !== 'text/csv' || identity.bytes > fileLimits.exportBytes) {
      stream.destroy?.();
      throw new InvalidStoredCsv('File metadata fails integrity verification.');
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      total += chunk.length;
      if (total > identity.bytes) throw new InvalidStoredCsv('File exceeds its recorded size.');
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks, total);
    if (total !== identity.bytes || csvDigest(bytes) !== identity.sha256) throw new InvalidStoredCsv('File fails checksum verification.');
    return bytes;
  }

  async download(key: string, name: string) {
    const expiresIn = 60;
    const expiresAt = new Date(Date.now() + expiresIn * 1_000).toISOString();
    const filename = encodeURIComponent(name).replace(/[!'()*]/g,(char) => `%${char.charCodeAt(0).toString(16)}`);
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: key,
      ResponseContentType: 'text/csv', ResponseContentDisposition: `attachment; filename="supplygrid.csv"; filename*=UTF-8''${filename}`,
      ResponseCacheControl: 'private, no-store' }), { expiresIn });
    return { url, expiresAt };
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(8_000) });
  }
}
