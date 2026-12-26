import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { ApiEnvironment } from '../../config/env.schema';
import { AccountSessionService } from './account-session.service';

export type AccountRequest = Request & { accountSession: Awaited<ReturnType<AccountSessionService['require']>> };

@Injectable()
export class AccountSessionGuard implements CanActivate {
  constructor(private readonly sessions: AccountSessionService, private readonly config: ConfigService<ApiEnvironment>) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<AccountRequest>();
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const expected = this.config.get('AUTH', { infer: true })?.origin;
      if (!expected || request.headers.origin !== expected) throw new ForbiddenException();
    }
    request.accountSession = await this.sessions.require(request);
    return true;
  }
}
