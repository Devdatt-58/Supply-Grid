import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export type StorageConfiguration = Readonly<{
  bucket: string;
  region: string;
  endpoint?: string;
  credentials?: { accessKeyId: string; secretAccessKey: string };
}>;

export function loadStorageConfiguration(env: Record<string, unknown>, mode: string): StorageConfiguration | undefined {
  const bucket = env.S3_PRIVATE_BUCKET;
  const region = env.S3_REGION;
  const endpoint = env.S3_ENDPOINT;
  const credentialFile = env.S3_CREDENTIALS_FILE;
  if ([bucket, region, endpoint, credentialFile].every((value) => value === undefined)) return;
  try {
    if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      typeof region !== 'string' || !/^[a-z0-9-]{4,30}$/.test(region)) throw new Error();
    if (endpoint !== undefined) {
      if (typeof endpoint !== 'string') throw new Error();
      const url = new URL(endpoint);
      const local = mode !== 'production' && url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
      if (url.origin !== endpoint || (!local && url.protocol !== 'https:')) throw new Error();
    }
    let credentials: StorageConfiguration['credentials'];
    if (credentialFile !== undefined) {
      if (typeof credentialFile !== 'string' || !isAbsolute(credentialFile) || mode === 'production') throw new Error();
      const data: unknown = JSON.parse(readFileSync(credentialFile, 'utf8'));
      if (!data || typeof data !== 'object' || !('accessKeyId' in data) || !('secretAccessKey' in data) ||
        typeof data.accessKeyId !== 'string' || typeof data.secretAccessKey !== 'string' ||
        !/^[A-Za-z0-9]{3,128}$/.test(data.accessKeyId) || !/^\S{8,256}$/.test(data.secretAccessKey)) throw new Error();
      credentials = { accessKeyId: data.accessKeyId, secretAccessKey: data.secretAccessKey };
    }
    return Object.freeze({ bucket, region, endpoint: endpoint as string | undefined, credentials });
  } catch {
    throw new Error('Invalid private S3 storage configuration.');
  }
}
