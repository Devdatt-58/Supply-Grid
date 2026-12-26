import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@supplygrid/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';
import { AccountSessionService } from '../src/modules/auth/account-session.service';
import { authEngineToken } from '../src/modules/auth/auth-engine';
import { UsersController } from '../src/modules/users/users.controller';

const origin = 'http://localhost:3000';
const profile = '/api/v1/users/me';
type DeleteMode = 'allow' | 'skip' | 'fail';

async function createEngine(deleteMode: () => DeleteMode) {
  const { betterAuth } = await import('better-auth/minimal');
  const { createAuthMiddleware } = await import('better-auth/api');
  const { memoryAdapter } = await import('better-auth/adapters/memory');
  return betterAuth({
    baseURL: origin,
    secret: randomBytes(32).toString('base64url'),
    database: memoryAdapter({ user: [], account: [], session: [] }),
    emailAndPassword: { enabled: true },
    telemetry: { enabled: false },
    logger: { disabled: true },
    hooks: {
      after: createAuthMiddleware(async (context) => {
        if (context.path === '/revoke-session' && deleteMode() === 'skip') {
          context.setCookie('revocation-fixture', 'discard');
        }
      }),
    },
    databaseHooks: {
      session: {
        delete: {
          before: async () => {
            const mode = deleteMode();
            if (mode === 'skip') return false;
            if (mode === 'fail') throw new Error('Synthetic session storage failure');
          },
        },
      },
    },
  });
}

describe('Nest session revocation with Better Auth', () => {
  let app: INestApplication;
  let engine: Awaited<ReturnType<typeof createEngine>>;
  let mode: DeleteMode;
  let credential: { email: string; password: string };
  let currentCookie: string;
  let currentId: string;
  let currentToken: string;

  const cookieHeader = (headers: Headers) => headers.getSetCookie().map(cookie => cookie.split(';', 1)[0]).join('; ');
  const revoke = (path: string) => request(app.getHttpServer()).post(`${profile}/sessions/${path}`)
    .set('Origin', origin).set('Cookie', currentCookie);
  const getProfile = (cookie: string) => request(app.getHttpServer()).get(profile).set('Cookie', cookie);
  const newSession = async () => cookieHeader((await engine.api.signInEmail({ body: credential, returnHeaders: true })).headers);

  beforeAll(async () => {
    engine = await createEngine(() => mode);
    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        AccountSessionService,
        { provide: authEngineToken, useValue: engine },
        { provide: ConfigService, useValue: { get: () => ({ origin }) } },
      ],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });

  beforeEach(async () => {
    mode = 'allow';
    credential = { email: `${randomUUID()}@example.invalid`, password: randomBytes(24).toString('base64url') };
    const signup = await engine.api.signUpEmail({ body: { ...credential, name: 'Revocation fixture' }, returnHeaders: true });
    currentCookie = cookieHeader(signup.headers);
    const current = await engine.api.getSession({ headers: new Headers({ cookie: currentCookie }) });
    if (!current) throw new Error('Revocation fixture has no authenticated session');
    currentId = current.session.id;
    currentToken = current.session.token;
  });

  afterAll(async () => { await app?.close(); });

  it('returns a sanitized 500 and no cookies when individual deletion leaves the session in place', async () => {
    mode = 'skip';
    const library = await engine.api.revokeSession({
      headers: new Headers({ cookie: currentCookie }), body: { token: currentToken }, returnHeaders: true,
    });
    expect(library.response.status).toBe(false);
    expect(library.headers.getSetCookie()).toHaveLength(1);
    const response = await revoke(`${currentId}/revoke`).expect(500);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('INTERNAL_ERROR');
    expect(response.headers).not.toHaveProperty('set-cookie');
    await getProfile(currentCookie).expect(200);
  });

  it('forwards the clearing cookie only after successful current-session revocation', async () => {
    const response = await revoke(`${currentId}/revoke`).expect(200);
    expect(response.body).toMatchObject({ success: true, data: { current: true } });
    expect(response.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/session_token=;.*Max-Age=0/i),
    ]));
    await getProfile(currentCookie).expect(401);
  });

  it('returns a sanitized 500 and no cookies when revoke-others rejects', async () => {
    const other = await newSession();
    mode = 'fail';
    const response = await revoke('revoke-others').expect(500);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('INTERNAL_ERROR');
    expect(response.headers).not.toHaveProperty('set-cookie');
    await getProfile(other).expect(200);
  });

  it('revokes the other session and preserves the current one on success', async () => {
    const other = await newSession();
    const response = await revoke('revoke-others').expect(200);
    expect(response.body).toMatchObject({ success: true, data: { current: false } });
    await getProfile(other).expect(401);
    await getProfile(currentCookie).expect(200);
  });
});
