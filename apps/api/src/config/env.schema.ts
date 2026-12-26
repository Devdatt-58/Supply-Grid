import { loadDatabaseConfig, loadTestDatabaseConfig, type DatabaseConfig, type TestDatabaseConfig } from '@supplygrid/database';
import { loadAuthConfig, type AuthConfig } from '../modules/auth/auth-config';

export interface ApiEnvironment {
  NODE_ENV: 'development' | 'test' | 'production';
  APP_PORT: number;
  DATABASE: DatabaseConfig | TestDatabaseConfig;
  AUTH?: AuthConfig;
}

export function validateEnvironment(input: Record<string, unknown>): ApiEnvironment {
  const mode = Object.hasOwn(input, 'NODE_ENV') ? input.NODE_ENV : 'development';
  if (mode !== 'development' && mode !== 'test' && mode !== 'production') {
    throw new Error('Invalid NODE_ENV. Expected development, test, or production.');
  }

  const rawPort = Object.hasOwn(input, 'APP_PORT') ? input.APP_PORT : '4000';
  const port = typeof rawPort === 'string' && rawPort.length > 0 && !/[^0-9]/.test(rawPort)
    ? Number(rawPort)
    : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid APP_PORT. Expected a decimal integer from 1 through 65535.');
  }

  const auth = loadAuthConfig(input, mode);
  const authEnvironment = auth ? { AUTH: auth } : {};
  const isolatedSpike = input.SUPPLYGRID_F02_SPIKE === 'yes';
  if (isolatedSpike && auth) throw new Error('The isolated spike and application authentication cannot run together.');
  if (isolatedSpike || input.SUPPLYGRID_F02_TEST_DATABASE === 'yes') {
    const testDatabaseEnvironment = Object.fromEntries(Object.entries(input)
      .filter(([key]) => /^(?:PG|DATABASE|MIGRATION_DB|TEST_DATABASE|TEST_MIGRATION_DB)/i.test(key))
      .map(([key, value]) => [key, typeof value === 'string' ? value : undefined]));
    const database = loadTestDatabaseConfig({ ...testDatabaseEnvironment, NODE_ENV: mode });
    return { NODE_ENV: mode, APP_PORT: port, DATABASE: database, ...authEnvironment };
  }

  const databaseEnvironment = Object.fromEntries(
    ['DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_NAME', 'DATABASE_USER', 'DATABASE_PASSWORD_FILE']
      .map((key) => [key, typeof input[key] === 'string' ? input[key] : undefined]),
  );
  const database = loadDatabaseConfig(databaseEnvironment);
  return { NODE_ENV: mode, APP_PORT: port, DATABASE: database, ...authEnvironment };
}
