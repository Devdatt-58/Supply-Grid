import {
  Controller, Get, Inject, Injectable, Module, UnauthorizedException, UseGuards,
  type CanActivate, type ExecutionContext, type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import * as schema from '@supplygrid/database/f02-spike-auth';
import type { Express, Request } from 'express';
import { configureApp } from '../config/configure-app';
import type { ApiEnvironment } from '../config/env.schema';
import { ApplicationLogger, logger } from '../http/logger';
import { DatabaseModule } from '../modules/database/database.module';
import { DatabaseService } from '../modules/database/database.service';

const authPath = '/api/v1/auth';
const spikeAuth = Symbol('F02.01 Better Auth');

async function createAuth(database: DatabaseService) {
  const { betterAuth } = await import('better-auth/minimal');
  const { drizzleAdapter } = await import('better-auth/adapters/drizzle');
  const origin = new URL(process.env.SUPPLYGRID_F02_ORIGIN ?? '');
  const secret = process.env.SUPPLYGRID_F02_SECRET;
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' ||
      origin.origin !== process.env.SUPPLYGRID_F02_ORIGIN || !origin.port || !secret || secret.length < 32) {
    throw new Error('Invalid disposable F02.01 authentication configuration.');
  }
  return betterAuth({
    baseURL: origin.origin,
    basePath: authPath,
    secret,
    trustedOrigins: [origin.origin],
    database: drizzleAdapter(database.db, { provider: 'pg', schema, transaction: true }),
    advanced: {
      cookiePrefix: 'supplygrid-f02-spike',
      // Better Auth defaults to skipping origin checks under NODE_ENV=test.
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    emailAndPassword: { enabled: true },
    user: { modelName: 'users' },
    account: { modelName: 'accounts' },
    session: { modelName: 'sessions', cookieCache: { enabled: false } },
    verification: { modelName: 'verifications' },
    telemetry: { enabled: false },
    logger: { disabled: true },
  });
}

type SpikeAuth = Awaited<ReturnType<typeof createAuth>>;

@Injectable()
class SpikeSessionGuard implements CanActivate {
  constructor(@Inject(spikeAuth) private readonly auth: SpikeAuth) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { fromNodeHeaders } = await import('better-auth/node');
    const request = context.switchToHttp().getRequest<Request>();
    const session = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      query: { disableRefresh: true },
    });
    if (!session) throw new UnauthorizedException();
    return true;
  }
}

@Controller('f02-spike')
@UseGuards(SpikeSessionGuard)
class SpikeController {
  @Get('session')
  session() {
    return { authenticated: true };
  }
}

export async function bootstrapSpike(): Promise<INestApplication> {
  if (process.env.NODE_ENV !== 'test' || process.env.SUPPLYGRID_F02_SPIKE !== 'yes') {
    throw new Error('An explicit test-only F02.01 opt-in is required.');
  }
  const { AppModule } = await import('../app.module.js');
  @Module({
    imports: [AppModule, DatabaseModule],
    controllers: [SpikeController],
    providers: [SpikeSessionGuard, { provide: spikeAuth, inject: [DatabaseService], useFactory: createAuth }],
  })
  class SpikeModule {}

  const app = await NestFactory.create(SpikeModule, { logger: new ApplicationLogger(), abortOnError: false });
  try {
    const config = app.get(ConfigService<ApiEnvironment>);
    if (config.getOrThrow('DATABASE', { infer: true }).user !== 'supplygrid_test_runtime') {
      throw new Error('The F02.01 spike requires the guarded test runtime.');
    }
    const { toNodeHandler } = await import('better-auth/node');
    const handler = toNodeHandler(app.get<SpikeAuth>(spikeAuth));
    configureApp(app, 'test');
    const express = app.getHttpAdapter().getInstance() as Express;
    express.post([
      `${authPath}/sign-up/email`, `${authPath}/sign-in/email`, `${authPath}/sign-out`, `${authPath}/revoke-session`,
    ], handler);
    express.get(`${authPath}/get-session`, handler);
    app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
    await app.listen(config.getOrThrow('APP_PORT', { infer: true }));
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (require.main === module) {
  void bootstrapSpike().catch(() => {
    logger.error({ event: 'f02.spike.startup.failed' }, 'F02.01 test API startup failed.');
    process.exitCode = 1;
  });
}
