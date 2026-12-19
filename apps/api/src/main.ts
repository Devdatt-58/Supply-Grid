import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ConsoleLogger, type INestApplication } from '@nestjs/common';
import { configureApp } from './config/configure-app';
import type { ApiEnvironment } from './config/env.schema';

// Keep normal framework logs; never forward raw exception arguments or stacks.
class ApplicationLogger extends ConsoleLogger {
  override error(): void {
    super.error('Application error. Sensitive diagnostics withheld.');
  }
}

export async function bootstrap(): Promise<INestApplication> {
  const { AppModule } = await import('./app.module.js');
  const app = await NestFactory.create(AppModule, { logger: new ApplicationLogger(), abortOnError: false });
  try {
    const config = app.get(ConfigService<ApiEnvironment>);
    const port = config.getOrThrow('APP_PORT', { infer: true });

    configureApp(app);
    app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
    await app.listen(port);
    return app;
  } catch {
    await app.close();
    throw new Error('API startup failed.');
  }
}
if (require.main === module) {
  void bootstrap().catch(() => {
    console.error('API startup failed. Check configuration and local resources.');
    process.exitCode = 1;
  });
}
