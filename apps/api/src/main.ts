import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { configureApp } from './config/configure-app';
import type { ApiEnvironment } from './config/env.schema';
import { ApplicationLogger, logger } from './http/logger';
import { mountAuth } from './modules/auth/auth.module';
import { AccountSessionService } from './modules/auth/account-session.service';
import { TenantGuard } from './modules/organizations/tenant.guard';
import { createRealtimeGateway } from './modules/notifications/realtime';
import { NotificationsService } from './modules/notifications/notifications.service';

export async function bootstrap(): Promise<INestApplication> {
  const { AppModule } = await import('./app.module.js');
  const app = await NestFactory.create(AppModule, { logger: new ApplicationLogger(), abortOnError: false });
  try {
    const config = app.get(ConfigService<ApiEnvironment>);
    const port = config.getOrThrow('APP_PORT', { infer: true });

    configureApp(app, config.getOrThrow('NODE_ENV', { infer: true }));
    await mountAuth(app, config);
    app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
    const auth=config.get('AUTH',{infer:true});
    if(auth){
      const server=app.getHttpServer() as import('node:http').Server;
      const gateway=createRealtimeGateway(server,auth.origin,app.get(AccountSessionService),app.get(TenantGuard));
      app.get(NotificationsService).closeRealtime=()=>gateway.close();
    }
    await app.listen(port);
    return app;
  } catch {
    await app.close();
    throw new Error('API startup failed.');
  }
}
if (require.main === module) {
  void bootstrap().catch(() => {
    logger.error({ event: 'startup.failed' }, 'API startup failed. Check configuration and local resources.');
    process.exitCode = 1;
  });
}
