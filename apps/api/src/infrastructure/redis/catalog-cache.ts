import { createHash, randomUUID } from 'node:crypto';
import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { catalogRecordSchema, type CatalogKind, type CatalogListQuery } from '@supplygrid/contracts';
import type Redis from 'ioredis';
import type { ApiEnvironment } from '../../config/env.schema';
import { createRedisConnection } from './redis-connection';

const ttlSeconds = 90;
const itemList = catalogRecordSchema.array().max(51);
type CatalogRows = ReturnType<typeof itemList.parse>;
type Scope = { organizationId: string; membershipId: string; canWrite: boolean };

@Injectable()
export class CatalogCache implements OnApplicationShutdown, OnModuleInit {
  private readonly redis?: Redis;

  constructor(config: ConfigService<ApiEnvironment>) {
    const endpoint = config.get('REDIS', { infer: true })?.cache;
    if (!endpoint) return;
    this.redis = createRedisConnection(endpoint, 'cache');
  }

  onModuleInit() {
    void this.redis?.connect().catch(() => undefined);
  }

  onApplicationShutdown() {
    this.redis?.disconnect();
  }

  private namespace(organizationId: string, kind: CatalogKind) {
    return `supplygrid:cache:v1:catalog:${organizationId}:${kind}`;
  }

  async invalidate(organizationId: string, kind: CatalogKind): Promise<void> {
    if (this.redis?.status !== 'ready') return;
    await this.redis.set(`${this.namespace(organizationId, kind)}:generation`, randomUUID(), 'EX', ttlSeconds * 2)
      .catch(() => undefined);
  }

  async read(scope: Scope, kind: CatalogKind, query: CatalogListQuery, load: () => Promise<unknown[]>): Promise<CatalogRows> {
    const redis = this.redis;
    if (redis?.status !== 'ready') return itemList.parse(await load());
    const namespace = this.namespace(scope.organizationId, kind);
    const generationKey = `${namespace}:generation`;
    let generation = await redis.get(generationKey).catch(() => undefined);
    if (generation === undefined) return itemList.parse(await load());
    if (generation === null) {
      const candidate = randomUUID();
      const inserted = await redis.set(generationKey, candidate, 'EX', ttlSeconds * 2, 'NX').catch(() => null);
      if (!inserted) return itemList.parse(await load());
      generation = candidate;
    }
    const filters = createHash('sha256').update(JSON.stringify([query.after, query.search, query.activeOnly])).digest('hex');
    const key = `${namespace}:${generation}:${scope.membershipId}:${scope.canWrite ? 'write' : 'read'}:${filters}`;
    const cached = await redis.get(key).catch(() => undefined);
    if (cached && cached.length <= 256_000) {
      try {
        return itemList.parse(JSON.parse(cached));
      } catch {
        // Ignore obsolete or malformed entries and refresh from the database.
      }
    }
    const rows = itemList.parse(await load());
    // A slow fill under a previous token cannot restore an invalidated page.
    const serialized = JSON.stringify(rows);
    if (serialized.length <= 256_000) await redis.set(key, serialized, 'EX', ttlSeconds).catch(() => undefined);
    return rows;
  }
}
