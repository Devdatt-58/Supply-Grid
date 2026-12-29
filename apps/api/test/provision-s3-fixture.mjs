import assert from 'node:assert/strict';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { loadStorageConfiguration } from '../dist/infrastructure/storage/storage-config.js';

assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED,'yes');
assert.equal(process.env.NODE_ENV,'test');
assert.match(process.env.S3_ENDPOINT??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const config=loadStorageConfiguration(process.env,'test');
assert.ok(config?.credentials);
assert.match(config.bucket,/^supplygrid-(ci|local)-/);
const s3=new S3Client({...config,forcePathStyle:true});
try {
  const result=await s3.send(new CreateBucketCommand({Bucket:config.bucket}),{abortSignal:AbortSignal.timeout(10_000)});
  assert.ok(result.$metadata.httpStatusCode===200||result.$metadata.httpStatusCode===201);
} catch(error) {
  if (error.name!=='BucketAlreadyOwnedByYou') throw error;
} finally { s3.destroy(); }
