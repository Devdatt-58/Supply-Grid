import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createDatabaseClient, type Database } from '@supplygrid/database';
import { DatabaseModule } from './database.module';
import { DatabaseService } from './database.service';

jest.mock('@supplygrid/database', () => ({
  ...jest.requireActual<typeof import('@supplygrid/database')>('@supplygrid/database'),
  createDatabaseClient: jest.fn(),
}));

describe('DatabaseService lifecycle', () => {
  const create = jest.mocked(createDatabaseClient);

  beforeEach(() => jest.clearAllMocks());

  it('owns one typed client per context and awaits exactly one shutdown', async () => {
    let release!: () => void;
    const closing = new Promise<void>((resolve) => { release = resolve; });
    const close = jest.fn(() => closing);
    const db = {} as Database;
    create.mockReturnValue({ db, close, ready: jest.fn().mockResolvedValue(true) });
    const config = { host: '127.0.0.1', port: 5432, database: 'synthetic', user: 'supplygrid_app' };
    const app = await Test.createTestingModule({ imports: [DatabaseModule] })
      .overrideProvider(ConfigService).useValue(new ConfigService({ DATABASE: config })).compile();
    await app.init();
    const service = app.get(DatabaseService);
    expect(app.get(DatabaseService)).toBe(service);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(config);
    const typed: Database = service.db;
    expect(typed).toBe(db);
    let completed = false;
    const shutdown = app.close().then(() => { completed = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(close).toHaveBeenCalledTimes(1);
    expect(completed).toBe(false);
    const first = service.onApplicationShutdown();
    expect(service.onApplicationShutdown()).toBe(first);
    release();
    await shutdown;
    expect(completed).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('sanitizes shutdown failures without retrying client closure', async () => {
    const close = jest.fn().mockRejectedValue(new Error('sensitive synthetic diagnostic'));
    create.mockReturnValue({ db: {} as Database, close, ready: jest.fn().mockResolvedValue(false) });
    const service = new DatabaseService(new ConfigService({ DATABASE: {} }));
    await expect(service.onApplicationShutdown()).rejects.toThrow('Database shutdown failed.');
    await expect(service.onApplicationShutdown()).rejects.toThrow('Database shutdown failed.');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('uses the same client and sanitizes readiness errors', async () => {
    const ready = jest.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('sensitive'))
      .mockResolvedValueOnce(true);
    create.mockReturnValue({ db: {} as Database, close: jest.fn(), ready });
    const service = new DatabaseService(new ConfigService({ DATABASE: {} }));
    await expect(service.ready()).resolves.toBe(true);
    await expect(service.ready()).resolves.toBe(false);
    await expect(service.ready()).resolves.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
