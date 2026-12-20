import type { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiExceptionFilter, ApiResponseInterceptor, requestContext } from '../http/boundary';
import type { ApiEnvironment } from './env.schema';
import { configureOpenApi } from './openapi';

export function configureApp(app: INestApplication, mode: ApiEnvironment['NODE_ENV'] = 'test'): void {
  app.use(requestContext);
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new ApiResponseInterceptor(app.get(Reflector)));
  configureOpenApi(app, mode);
}
