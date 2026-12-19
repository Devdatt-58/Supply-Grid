import type { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { ApiEnvironment } from '../../config/env.schema';
import { DatabaseService } from './database.service';

export type VerificationResult =
  | { ok: true; database: string; role: 'supplygrid_app'; superuser: false; canCreatePublic: false; closed: true }
  | { ok: false; message: 'Database verification failed.' };

async function createContext(): Promise<INestApplicationContext> {
  const { AppModule } = await import('../../app.module.js');
  return NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
}

// The optional factory enables isolated lifecycle tests; the CLI always uses AppModule.
export async function verifyConnection(
  factory: () => Promise<INestApplicationContext> = createContext,
): Promise<VerificationResult> {
  let app: INestApplicationContext | undefined;
  let result: VerificationResult = { ok: false, message: 'Database verification failed.' };
  try {
    app = await factory();
    const expected = app.get(ConfigService<ApiEnvironment>).getOrThrow('DATABASE', { infer: true });
    const service = app.get(DatabaseService);
    const query = await service.db.execute<{
      database_name: string; role_name: string; is_superuser: boolean; can_create_public: boolean;
    }>(`SELECT current_database() AS database_name, current_user AS role_name,
          rolsuper AS is_superuser,
          has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public
        FROM pg_catalog.pg_roles WHERE rolname = current_user`);
    const row = query.rows[0];
    if (query.rows.length !== 1 || !row || row.database_name !== expected.database ||
        row.role_name !== 'supplygrid_app' || row.is_superuser !== false || row.can_create_public !== false) {
      throw new Error('Unexpected database identity or privileges.');
    }
    result = { ok: true, database: row.database_name, role: 'supplygrid_app', superuser: false, canCreatePublic: false, closed: true };
  } catch {
    result = { ok: false, message: 'Database verification failed.' };
  } finally {
    if (app) {
      try {
        await app.close();
      } catch {
        result = { ok: false, message: 'Database verification failed.' };
      }
    }
  }
  return result;
}

if (require.main === module) {
  void verifyConnection().then((result) => {
    console.log(JSON.stringify(result));
    process.exitCode = result.ok ? 0 : 1;
  });
}
