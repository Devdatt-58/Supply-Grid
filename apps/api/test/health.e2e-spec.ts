import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';
import { DatabaseService } from '../src/modules/database/database.service';

describe('Health HTTP endpoints', () => {
  let app: INestApplication;
  let unavailable: Server;
  const sockets = new Set<Socket>();

  beforeAll(async () => {
    const cwd = process.cwd();
    const directory = mkdtempSync(join(tmpdir(), 'supplygrid-health-e2e-'));
    const credential = join(directory, 'synthetic-password');
    writeFileSync(credential, 'synthetic-only-not-a-live-credential\n');
    unavailable = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => unavailable.listen(0, '127.0.0.1', resolve));
    const address = unavailable.address();
    if (!address || typeof address === 'string') throw new Error('Synthetic listener unavailable');
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'test',
      APP_PORT: '4100',
      DATABASE_HOST: '127.0.0.1',
      DATABASE_PORT: String(address.port),
      DATABASE_NAME: 'synthetic',
      DATABASE_USER: 'supplygrid_app',
      DATABASE_PASSWORD_FILE: credential,
    });

    try {
      process.chdir(directory);
      const { AppModule } = jest.requireActual<typeof import('../src/app.module')>(
        '../src/app.module',
      );
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = moduleRef.createNestApplication();
      configureApp(app);
      await app.init();
    } finally {
      process.chdir(cwd);
      environment.restore();
      unlinkSync(credential);
      rmdirSync(directory);
    }
  });

  afterAll(async () => {
    await app?.close();
    for (const socket of sockets) socket.destroy();
    if (unavailable) await new Promise<void>((resolve) => unavailable.close(() => resolve()));
  });

  it('serves the prefixed liveness endpoint', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200)
      .expect('Content-Type', /^application\/json(?:\s*;\s*charset=[\w-]+)?$/i);

    expect(response.body).toStrictEqual({ status: 'ok' });
  });

  it('returns 404 for the unprefixed path', async () => {
    await request(app.getHttpServer()).get('/health/live').expect(404);
  });

  it('bounds a real connection failure and keeps liveness independent', async () => {
    expect(sockets.size).toBe(0);
    const start = Date.now();
    await expect(app.get(DatabaseService).db.execute('SELECT 1')).rejects.toThrow();
    expect(Date.now() - start).toBeGreaterThanOrEqual(4500);
    expect(Date.now() - start).toBeLessThan(8000);
    const response = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    expect(response.body).toStrictEqual({ status: 'ok' });
  }, 12000);

  it('returns bounded sanitized 503 over HTTP against an unresponsive TCP peer', async () => {
    const start = Date.now();
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(response.body).toStrictEqual({ status: 'unavailable' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(Date.now() - start).toBeLessThan(8000);
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  }, 12000);

  it('recovers HTTP readiness without restarting the application (mocked dependency)', async () => {
    const ready = jest.spyOn(app.get(DatabaseService), 'ready')
      .mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    try {
      for (const status of [200, 503, 200]) {
        const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(status);
        expect(response.body).toStrictEqual({ status: status === 200 ? 'ok' : 'unavailable' });
        await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
      }
      expect(ready).toHaveBeenCalledTimes(3);
    } finally { ready.mockRestore(); }
  });
});
