import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';

describe('Health HTTP endpoints', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const cwd = process.cwd();
    const directory = mkdtempSync(join(tmpdir(), 'supplygrid-health-e2e-'));
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'test',
      APP_PORT: '4100',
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
      rmdirSync(directory);
    }
  });

  afterAll(async () => {
    await app?.close();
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
});
