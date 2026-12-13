import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './config/configure-app';
import type { ApiEnvironment } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService<ApiEnvironment>);
  const port = config.getOrThrow('APP_PORT', { infer: true });

  configureApp(app);
  await app.listen(port);
}
void bootstrap();
