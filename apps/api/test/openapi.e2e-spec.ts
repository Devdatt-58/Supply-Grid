import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';
import { HealthController } from '../src/health/health.controller';
import { DatabaseService } from '../src/modules/database/database.service';

describe('OpenAPI documentation', () => {
  it.each(['development', 'test', 'production'] as const)('restricts documentation in %s', async (mode) => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: DatabaseService, useValue: { ready: () => true } }],
    }).compile();
    const app = module.createNestApplication();
    configureApp(app, mode);
    await app.init();
    try {
      const expected = mode === 'development' ? 200 : 404;
      await request(app.getHttpServer()).get('/api/docs/').expect(expected);
      const spec = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(expected);
      if (mode === 'development') {
        expect(Object.keys(spec.body.paths).sort()).toEqual(['/api/v1/health/live', '/api/v1/health/ready']);
        expect(spec.body.paths['/api/v1/health/live'].get.responses['200'].content['application/json'].schema.properties.status.enum).toEqual(['ok']);
        const unavailable = spec.body.paths['/api/v1/health/ready'].get.responses['503'];
        expect(unavailable.content['application/json'].schema.properties.status.enum).toEqual(['unavailable']);
        expect(unavailable.headers['Cache-Control'].schema.enum).toEqual(['no-store']);
        expect(spec.headers['cache-control']).toBe('no-store');
      }
      await request(app.getHttpServer()).get('/api/docs-yaml').expect(404);
      await request(app.getHttpServer()).get('/api/docs-json').expect(404);
      await request(app.getHttpServer()).get('/api/docs/swagger-ui.css').expect(expected);
    } finally {
      await app.close();
    }
  });
});
