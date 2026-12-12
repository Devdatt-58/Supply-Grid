import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import type { ApiEnvironment } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService<ApiEnvironment>);
  const port = config.getOrThrow('APP_PORT', { infer: true });

  app.setGlobalPrefix('api/v1');
  await app.listen(port);
}
void bootstrap();
