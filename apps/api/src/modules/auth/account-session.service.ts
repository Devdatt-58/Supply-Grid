import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import type { Request } from 'express';
import { authEngineToken, type AuthEngine } from './auth-engine';

@Injectable()
export class AccountSessionService {
  constructor(@Inject(authEngineToken) readonly engine: AuthEngine | null) {}

  require(request: Request) { return this.requireHeaders(request.headers); }

  async requireHeaders(input: IncomingHttpHeaders) {
    if (!this.engine) throw new UnauthorizedException();
    const { fromNodeHeaders } = await import('better-auth/node');
    const headers = fromNodeHeaders(input);
    const current = await this.engine.api.getSession({ headers, query: { disableRefresh: true } });
    if (!current) throw new UnauthorizedException();
    return { engine: this.engine, headers, current };
  }
}
