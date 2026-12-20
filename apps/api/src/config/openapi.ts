import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import type { ApiEnvironment } from './env.schema';

export function configureOpenApi(app: INestApplication, mode: ApiEnvironment['NODE_ENV']): void {
  if (mode !== 'development') return;
  const path = '/api/docs';
  app.use(path, (request: Request, response: Response, next: NextFunction) => {
    const address = request.socket.remoteAddress;
    if (address !== '::1' && address !== '127.0.0.1' && address !== '::ffff:127.0.0.1') {
      response.sendStatus(404);
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  const config = new DocumentBuilder()
    .setTitle('SupplyGrid API')
    .setDescription('Engineering foundation health endpoints.')
    .setVersion('1')
    .build();
  SwaggerModule.setup(path, app, () => SwaggerModule.createDocument(app, config), {
    raw: ['json'],
    jsonDocumentUrl: `${path}/openapi.json`,
    swaggerOptions: { supportedSubmitMethods: [] },
  });
}
