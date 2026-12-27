import { Module, type INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Express } from 'express';
import type { ApiEnvironment } from '../../config/env.schema';
import { DatabaseModule } from '../database/database.module';
import { DatabaseService } from '../database/database.service';
import { authBasePath, authEngineToken, createAuthEngine } from './auth-engine';
import { createAuthHandler } from './auth-http';
import { AccountSessionService } from './account-session.service';
import { AccountSessionGuard } from './account-session.guard';
import { UsersController } from '../users/users.controller';
import { createInvitationMail, invitationMailToken } from './auth-mail';

@Module({
  imports: [ConfigModule, DatabaseModule],
  controllers: [UsersController],
  providers: [AccountSessionService, AccountSessionGuard, {
    provide: authEngineToken,
    inject: [ConfigService, DatabaseService],
    useFactory(config: ConfigService<ApiEnvironment>, database: DatabaseService) {
      const auth = config.get('AUTH', { infer: true });
      return auth ? createAuthEngine(database.db, auth) : null;
    },
  }, {
    provide: invitationMailToken,
    inject: [ConfigService],
    useFactory(config: ConfigService<ApiEnvironment>) {
      const auth = config.get('AUTH', { infer: true });
      return auth?.invitationDirectLinksVerified ? createInvitationMail(auth) : null;
    },
  }],
  exports: [AccountSessionGuard, AccountSessionService, authEngineToken, invitationMailToken],
})
export class AuthModule {}

export async function mountAuth(app: INestApplication, config: ConfigService<ApiEnvironment>) {
  const settings = config.get('AUTH', { infer: true });
  if (!settings) return;
  const auth = app.get<Awaited<ReturnType<typeof createAuthEngine>>>(authEngineToken);
  const { toNodeHandler } = await import('better-auth/node');
  const express = app.getHttpAdapter().getInstance() as Express;
  if (settings.trustedProxies.length) express.set('trust proxy', settings.trustedProxies);
  const handler = toNodeHandler(createAuthHandler(auth, settings.origin));
  express.all(`${authBasePath}/{*route}`, (request, response) => {
    request.headers['x-supplygrid-client-ip'] = request.ip;
    return handler(request, response);
  });
}
