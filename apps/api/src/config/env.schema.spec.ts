import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { validateEnvironment } from './env.schema';

describe('API database environment validation', () => {
  const valid = {
    DATABASE_HOST: '127.0.0.1', DATABASE_PORT: '5432', DATABASE_NAME: 'synthetic',
    DATABASE_USER: 'supplygrid_app', DATABASE_PASSWORD_FILE: resolve('synthetic-password-not-read'),
  };

  it('preserves defaults, accepts explicit settings, and excludes migration configuration', () => {
    const result = validateEnvironment({ ...valid, MIGRATION_DB_PASSWORD_FILE: 'must-not-load' });
    expect(result.NODE_ENV).toBe('development');
    expect(result.APP_PORT).toBe(4000);
    expect(result.DATABASE.user).toBe('supplygrid_app');
    expect(Object.keys(result).sort()).toEqual(['APP_PORT', 'DATABASE', 'NODE_ENV']);
    expect(validateEnvironment({ ...valid, NODE_ENV: 'test', APP_PORT: '04100' }).APP_PORT).toBe(4100);
  });

  const spike = {
    NODE_ENV: 'test', SUPPLYGRID_F02_SPIKE: 'yes',
    TEST_DATABASE_HOST: '127.0.0.1', TEST_DATABASE_PORT: '5432',
    TEST_DATABASE_NAME: 'supplygrid_test', TEST_DATABASE_USER: 'supplygrid_test_runtime',
    TEST_DATABASE_PASSWORD_FILE: resolve(tmpdir(), 'f02-spike-synthetic-password-not-read'),
  };

  it('accepts only the opted-in guarded runtime configuration', () => {
    expect(validateEnvironment(spike).DATABASE).toMatchObject({
      database: 'supplygrid_test', user: 'supplygrid_test_runtime', host: '127.0.0.1', port: 5432,
    });
    expect(() => validateEnvironment({ ...spike, SUPPLYGRID_F02_SPIKE: undefined })).toThrow();
    expect(() => validateEnvironment({ ...spike, ...valid })).toThrow();
    expect(() => validateEnvironment({ ...spike, TEST_DATABASE_PASSWORD_FILE: valid.DATABASE_PASSWORD_FILE }))
      .toThrow('Credentials must be outside the repository.');
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'test', DATABASE_USER: 'supplygrid_test_runtime' })).toThrow();
  });

  it.each([
    ['NODE_ENV', 'production'], ['NODE_ENV', 'development'],
    ['TEST_DATABASE_USER', 'supplygrid_app'], ['TEST_DATABASE_USER', 'supplygrid_test_migrator'],
    ['TEST_DATABASE_NAME', 'supplygrid_dev'], ['TEST_DATABASE_HOST', 'localhost'], ['TEST_DATABASE_PORT', '5433'],
  ])('rejects the test path when %s is %s', (key, value) => {
    expect(() => validateEnvironment({ ...spike, [key]: value })).toThrow();
  });

  it.each(Object.keys(valid))('rejects missing %s without reading credentials', (key) => {
    const input: Record<string, unknown> = { ...valid };
    delete input[key];
    expect(() => validateEnvironment(input)).toThrow();
  });

  it.each([
    ['DATABASE_USER', 'supplygrid_bootstrap'], ['DATABASE_USER', 'supplygrid_migrator'],
    ['DATABASE_HOST', 'postgres://synthetic-secret@localhost'], ['DATABASE_PORT', '65536'],
    ['DATABASE_PORT', '5432junk'], ['DATABASE_PORT', 5432], ['DATABASE_NAME', 'invalid;name'],
    ['DATABASE_PASSWORD_FILE', 'relative-password'], ['NODE_ENV', ''], ['APP_PORT', ''],
    ['APP_PORT', '0'], ['APP_PORT', '65536'], ['APP_PORT', '4000suffix'],
  ])('rejects invalid %s with sanitized diagnostics', (key, value) => {
    try {
      validateEnvironment({ ...valid, [key]: value });
      throw new Error('Validation unexpectedly succeeded');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toMatch(/^Invalid |^Database password file/);
      expect(message).not.toContain('synthetic-secret');
      expect(message).not.toContain(valid.DATABASE_PASSWORD_FILE);
    }
  });
});
