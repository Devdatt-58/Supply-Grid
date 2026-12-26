import { Body, Controller, ForbiddenException, Get, HttpCode, InternalServerErrorException, NotFoundException, Param, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { updateProfileSchema, type AccountSummary, type SessionSummary } from '@supplygrid/contracts';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { accountSummary } from '../auth/auth-http';

@Controller('users/me')
@ApiExcludeController()
@UseGuards(AccountSessionGuard)
export class UsersController {
  @Get()
  getProfile(@Req() request: AccountRequest): AccountSummary {
    return accountSummary(request.accountSession.current.user);
  }

  @Patch()
  async updateProfile(@Req() request: AccountRequest,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: { name: string }): Promise<AccountSummary> {
    const { current, engine, headers } = request.accountSession;
    await engine.api.updateUser({ headers, body });
    return { ...accountSummary(current.user), name: body.name };
  }

  @Get('sessions')
  async getSessions(@Req() request: AccountRequest): Promise<SessionSummary[]> {
    const { current } = request.accountSession;
    const sessions = await this.listSessions(request);
    return sessions.map((session) => ({
      id: session.id,
      current: session.id === current.session.id,
      expiresAt: session.expiresAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      userAgent: session.userAgent?.slice(0, 256) ?? null,
    }));
  }

  @Post('sessions/:id/revoke')
  @HttpCode(200)
  async revoke(@Req() request: AccountRequest, @Param('id') id: string, @Res({ passthrough: true }) response: Response) {
    const { current, engine, headers } = request.accountSession;
    const sessions = await this.listSessions(request);
    const target = sessions.find((session) => session.id === id);
    if (!target) throw new NotFoundException();
    const result = await engine.api.revokeSession({ headers, body: { token: target.token }, returnHeaders: true });
    if (result.response.status !== true) throw new InternalServerErrorException();
    for (const cookie of result.headers.getSetCookie()) response.append('Set-Cookie', cookie);
    return { current: current.session.id === target.id };
  }

  @Post('sessions/revoke-others')
  @HttpCode(200)
  async revokeOthers(@Req() request: AccountRequest) {
    await this.listSessions(request);
    const { engine, headers } = request.accountSession;
    const result = await engine.api.revokeOtherSessions({ headers });
    if (result.status !== true) throw new InternalServerErrorException();
    return { current: false };
  }

  private async listSessions(request: AccountRequest) {
    const { engine, headers } = request.accountSession;
    try {
      return await engine.api.listSessions({ headers });
    } catch (error) {
      if (error && typeof error === 'object' && 'body' in error && error.body &&
          typeof error.body === 'object' && 'code' in error.body && error.body.code === 'SESSION_NOT_FRESH') {
        throw new ForbiddenException();
      }
      throw error;
    }
  }
}
