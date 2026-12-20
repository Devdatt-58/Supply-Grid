import { Body, Controller, Get, HttpCode, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, liveSchema, requestIdSchema } from '@supplygrid/contracts';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';
import { ZodValidationPipe } from '../src/http/boundary';
import { logger } from '../src/http/logger';

@Controller('test-boundary')
class TestController {
  @Post()
  echo(@Body(new ZodValidationPipe(liveSchema)) body: { status: 'ok' }) {
    return body;
  }

  @Get('failure')
  failure() {
    throw new Error('SELECT sensitive_sql FROM internal_table');
  }

  @Get('empty')
  @HttpCode(204)
  empty() {}
}

describe('HTTP boundary', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [TestController] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => { await app?.close(); });

  it('validates and wraps a successful request with the supplied request ID', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/test-boundary')
      .set('X-Request-ID', 'req_123').send({ status: 'ok' }).expect(201)
      .expect('X-Request-ID', 'req_123');
    expect(response.body).toStrictEqual({ success: true, data: { status: 'ok' }, requestId: 'req_123' });
  });

  it('rejects unknown fields and replaces unsafe request IDs', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/test-boundary')
      .set('X-Request-ID', 'unsafe, header').send({ status: 'ok', secret: 'private' }).expect(400);
    const body = apiErrorSchema.parse(response.body);
    expect(body.error).toEqual({ code: 'VALIDATION_ERROR', message: 'The request is invalid.', details: {} });
    expect(body.requestId).toMatch(/^req_/);
    expect(body.requestId).toBe(response.headers['x-request-id']);
  });

  it('sanitizes errors and logs only allowlisted request metadata', async () => {
    const log = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/test-boundary/failure?key=private-query')
        .set('Authorization', 'Bearer private-token')
        .set('Cookie', 'session=private-cookie').expect(500);
      const body = apiErrorSchema.parse(response.body);
      expect(body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', details: {} });
      expect(log).toHaveBeenCalledWith({
        event: 'request.completed',
        requestId: body.requestId,
        method: 'GET',
        operation: 'TestController.failure',
        status: 500,
        durationMs: expect.any(Number),
        errorCode: 'INTERNAL_ERROR',
      });
    } finally {
      log.mockRestore();
    }
  });

  it('keeps 204 responses empty while sending a valid request ID', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/test-boundary/empty').expect(204);
    expect(response.text).toBe('');
    expect(requestIdSchema.safeParse(response.headers['x-request-id']).success).toBe(true);
  });
});
