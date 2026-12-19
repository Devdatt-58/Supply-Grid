import type { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from './database.service';
import { verifyConnection } from './verify-connection';

describe('Internal database diagnostic', () => {
  const row = { database_name: 'synthetic', role_name: 'supplygrid_app', is_superuser: false, can_create_public: false };
  const failure = { ok: false, message: 'Database verification failed.' };
  function context(rows: unknown[] = [row]) {
    const execute = jest.fn().mockResolvedValue({ rows });
    const close = jest.fn().mockResolvedValue(undefined);
    const config = new ConfigService({ DATABASE: { database: 'synthetic' } });
    const app = {
      get: jest.fn((token: unknown) => token === DatabaseService ? { db: { execute } } : config), close,
    } as unknown as INestApplicationContext;
    return { app, execute, close };
  }

  it('queries through DI and awaits cleanup before reporting success', async () => {
    const { app, execute, close } = context();
    let release!: () => void;
    close.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    let completed = false;
    const running = verifyConnection(async () => app).then((result) => { completed = true; return result; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(completed).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatch(/^SELECT /);
    expect(close).toHaveBeenCalledTimes(1);
    release();
    expect(await running).toEqual({ ok: true, database: 'synthetic', role: 'supplygrid_app', superuser: false, canCreatePublic: false, closed: true });
  });

  it.each([
    [], [row, row], [{ ...row, database_name: 'wrong' }], [{ ...row, role_name: 'supplygrid_bootstrap' }],
    [{ ...row, is_superuser: true }], [{ ...row, can_create_public: true }],
  ])('rejects unexpected identity or privileges and closes', async (...rows) => {
    const { app, close } = context(rows);
    expect(await verifyConnection(async () => app)).toEqual(failure);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('suppresses query diagnostics and still closes', async () => {
    const { app, execute, close } = context();
    execute.mockRejectedValue(new Error('synthetic-secret and connection details'));
    expect(await verifyConnection(async () => app)).toEqual(failure);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reports closure failure as failure', async () => {
    const { app, close } = context();
    close.mockRejectedValue(new Error('synthetic-secret'));
    expect(await verifyConnection(async () => app)).toEqual(failure);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('sanitizes startup failure when no context was returned', async () => {
    expect(await verifyConnection(async () => { throw new Error('synthetic-secret'); })).toEqual(failure);
  });
});
