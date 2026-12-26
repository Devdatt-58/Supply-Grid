import { readFile } from 'node:fs/promises';
import * as schema from '@supplygrid/database/auth-schema';
import type { Database } from '@supplygrid/database';
import { maxPasswordLength, minPasswordLength } from '@supplygrid/contracts';
import type { AuthConfig } from './auth-config';
import { createAuthMail } from './auth-mail';

export const authBasePath = '/api/v1/auth';
export const authEngineToken = Symbol('Better Auth engine');

export async function createAuthEngine(db: Database, config: AuthConfig) {
  const secret = (await readFile(config.secretFile, 'utf8')).replace(/\r?\n$/, '');
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(secret)) {
    throw new Error('Invalid authentication secret file.');
  }
  const { betterAuth } = await import('better-auth/minimal');
  const { drizzleAdapter } = await import('better-auth/adapters/drizzle');
  const send = await createAuthMail(db, config, secret);
  return betterAuth({
    baseURL: config.origin,
    basePath: authBasePath,
    secret,
    trustedOrigins: [config.origin],
    advanced: {
      cookiePrefix: 'supplygrid',
      useSecureCookies: config.secureCookies,
      disableOriginCheck: false,
      disableCSRFCheck: false,
      ipAddress: { ipAddressHeaders: ['x-supplygrid-client-ip'] },
    },
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength,
      maxPasswordLength,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 30 * 60,
      sendResetPassword: ({ user, token }) => send('reset', user.email, token),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: 30 * 60,
      sendVerificationEmail: ({ user, token }) => send('verify', user.email, token),
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      modelName: 'auth_rate_limits',
      window: 60,
      max: 100,
      customRules: {
        '/sign-up/email': { window: 60, max: 10 },
        '/sign-in/email': { window: 60, max: 8 },
        '/send-verification-email': { window: 60, max: 5 },
        '/request-password-reset': { window: 60, max: 5 },
        '/reset-password': { window: 60, max: 8 },
        '/verify-email': { window: 60, max: 12 },
      },
    },
    user: { modelName: 'users' },
    account: { modelName: 'accounts' },
    session: {
      modelName: 'sessions',
      expiresIn: 7 * 24 * 60 * 60,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    verification: { modelName: 'verifications', storeIdentifier: 'hashed' },
    telemetry: { enabled: false },
    logger: { disabled: true },
  });
}

export type AuthEngine = Awaited<ReturnType<typeof createAuthEngine>>;
