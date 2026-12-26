import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { authEngineToken, type AuthEngine } from './auth-engine';

@Injectable()
export class AccountSessionService {
  constructor(@Inject(authEngineToken) readonly engine: AuthEngine | null) {}

  async require(request: Request) {
    if (!this.engine) throw new UnauthorizedException();
    const { fromNodeHeaders } = await import('better-auth/node');
    const headers = fromNodeHeaders(request.headers);
    const current = await this.engine.api.getSession({ headers, query: { disableRefresh: true } });
    if (!current) throw new UnauthorizedException();
    return { engine: this.engine, headers, current };
  }
}
