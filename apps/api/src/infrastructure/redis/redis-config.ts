import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export type RedisConfiguration = Readonly<{ queue?: string; cache?: string }>;

function endpoint(env: Record<string, unknown>, name: string, mode: string): URL | undefined {
  const direct = env[`${name}_URL`];
  const file = env[`${name}_URL_FILE`];
  if (direct === undefined && file === undefined) return;
  try {
    if (file !== undefined && (direct !== undefined || typeof file !== 'string' || !isAbsolute(file))) throw new Error();
    if (direct !== undefined && typeof direct !== 'string') throw new Error();
    if (mode === 'production' && file === undefined) throw new Error();
    const value = typeof file === 'string' ? readFileSync(file, 'utf8').trim() : String(direct);
    const url = new URL(value);
    if (![ 'redis:', 'rediss:' ].includes(url.protocol) || !url.hostname ||
      !['', '/', '/0'].includes(url.pathname) || url.search || url.hash) throw new Error();
    if (mode === 'production' && (url.protocol !== 'rediss:' || !url.password)) throw new Error();
    if (url.protocol === 'redis:' && !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) throw new Error();
    return url;
  } catch {
    throw new Error(`Invalid ${name} endpoint configuration.`);
  }
}

export function loadRedisConfiguration(env: Record<string, unknown>, mode: string): RedisConfiguration {
  const queue = endpoint(env, 'REDIS_QUEUE', mode);
  const cache = endpoint(env, 'REDIS_CACHE', mode);
  if (queue && cache && queue.hostname.toLowerCase().replace(/^localhost$/, '127.0.0.1') ===
    cache.hostname.toLowerCase().replace(/^localhost$/, '127.0.0.1') && (queue.port || '6379') === (cache.port || '6379')) {
    throw new Error('Queue Redis and cache Redis require separate servers.');
  }
  return Object.freeze({ queue: queue?.href, cache: cache?.href });
}
