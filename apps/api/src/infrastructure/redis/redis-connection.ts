import Redis from 'ioredis';
import { logger } from '../../http/logger';

export function createRedisConnection(url: string, purpose: 'queue-producer' | 'queue-worker' | 'cache') {
  const worker = purpose === 'queue-worker';
  const redis = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: worker,
    maxRetriesPerRequest: worker ? null : 0,
    connectTimeout: worker ? 2_000 : 650,
    ...(worker ? {} : { commandTimeout: purpose === 'cache' ? 120 : 2_000 }),
    retryStrategy: (attempt) => Math.min(100 * attempt, 2_000),
  });
  // Emit one transition per outage. Driver messages may contain connection details.
  let failed = false;
  redis.on('error', () => {
    if (!failed) logger.warn({ event: 'redis.unavailable', purpose });
    failed = true;
  });
  redis.on('ready', () => { failed = false; });
  return redis;
}
