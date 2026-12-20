import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createDatabaseClient, type Database, type DatabaseClient } from '@supplygrid/database';
import type { ApiEnvironment } from '../../config/env.schema';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly client: DatabaseClient;
  private closing?: Promise<void>;

  constructor(config: ConfigService<ApiEnvironment>) {
    this.client = createDatabaseClient(config.getOrThrow('DATABASE', { infer: true }));
  }

  get db(): Database {
    return this.client.db;
  }

  onApplicationShutdown(): Promise<void> {
    return (this.closing ??= this.client.close().catch(() => {
      throw new Error('Database shutdown failed.');
    }));
  }

  async ready(): Promise<boolean> {
    try {
      return await this.client.ready();
    } catch {
      return false;
    }
  }
}
