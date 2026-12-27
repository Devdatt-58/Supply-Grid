import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadAuthConfig } from './auth-config';

describe('authentication environment', () => {
  const secret = resolve(tmpdir(), 'synthetic-auth-secret-not-read');
  const outbox = resolve(tmpdir(), 'f02-mail');
  const local = { AUTH_ORIGIN: 'http://127.0.0.1:3000', AUTH_SECRET_FILE: secret, AUTH_MAIL_OUTBOX: outbox };

  it('allows local HTTP only outside production and requires the private test mail transport', () => {
    expect(loadAuthConfig(local, 'test')).toMatchObject({ secureCookies: false, mail: { transport: 'outbox' } });
    expect(() => loadAuthConfig(local, 'production')).toThrow();
    expect(() => loadAuthConfig({ ...local, AUTH_MAIL_OUTBOX: resolve('workspace-mail') }, 'test')).toThrow();
    expect(() => loadAuthConfig({ ...local, AUTH_ORIGIN: 'http://example.com' }, 'development')).toThrow();
  });

  it('requires an external provider key and HTTPS when starting production', () => {
    const https = { AUTH_ORIGIN: 'https://example.com', AUTH_SECRET_FILE: secret, AUTH_MAIL_FROM: 'accounts@example.com' };
    expect(() => loadAuthConfig(https, 'production')).toThrow();
    expect(loadAuthConfig({ ...https, AUTH_BREVO_KEY_FILE: resolve(tmpdir(), 'synthetic-provider-key-not-read') }, 'production'))
      .toMatchObject({ secureCookies: true, mail: { transport: 'brevo' } });
  });

  it('enables production invitation delivery only after direct, untracked links are verified', () => {
    const settings = {
      AUTH_ORIGIN: 'https://example.com', AUTH_SECRET_FILE: secret, AUTH_MAIL_FROM: 'accounts@example.com',
      AUTH_BREVO_KEY_FILE: resolve(tmpdir(), 'synthetic-provider-key-not-read'),
    };
    expect(loadAuthConfig(settings, 'production')?.invitationDirectLinksVerified).toBe(false);
    expect(loadAuthConfig({ ...settings, AUTH_INVITATION_DIRECT_LINKS_VERIFIED: 'yes' }, 'production')?.invitationDirectLinksVerified).toBe(true);
    expect(loadAuthConfig(local, 'test')?.invitationDirectLinksVerified).toBe(true);
  });

  it('accepts explicit trusted proxy addresses and rejects arbitrary trust specifications', () => {
    expect(loadAuthConfig({ ...local, AUTH_TRUSTED_PROXIES: '127.0.0.1, ::1' }, 'test')?.trustedProxies)
      .toEqual(['127.0.0.1', '::1']);
    expect(() => loadAuthConfig({ ...local, AUTH_TRUSTED_PROXIES: '0.0.0.0/0' }, 'test')).toThrow();
  });
});
