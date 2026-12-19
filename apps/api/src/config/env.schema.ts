import { loadDatabaseConfig, type DatabaseConfig } from '@supplygrid/database';

export interface ApiEnvironment {
  NODE_ENV: 'development' | 'test' | 'production';
  APP_PORT: number;
  DATABASE: DatabaseConfig;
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

  const databaseEnvironment = Object.fromEntries(
    ['DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_NAME', 'DATABASE_USER', 'DATABASE_PASSWORD_FILE']
      .map((key) => [key, typeof input[key] === 'string' ? input[key] : undefined]),
  );
  const database = loadDatabaseConfig(databaseEnvironment);
  return { NODE_ENV: mode, APP_PORT: port, DATABASE: database };
}
