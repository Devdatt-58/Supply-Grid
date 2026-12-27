import { isAbsolute, relative, resolve } from 'node:path';
import { isIP } from 'node:net';
import { authEmailSchema } from '@supplygrid/contracts';

export type AuthMailConfig = { transport: 'outbox'; directory: string } |
  { transport: 'brevo'; sender: string; keyFile: string };
export interface AuthConfig {
  origin: string;
  secretFile: string;
  secureCookies: boolean;
  trustedProxies: string[];
  mail: AuthMailConfig;
  invitationDirectLinksVerified: boolean;
}

function externalPath(path: unknown): path is string {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) return false;
  const location = relative(resolve(__dirname, '../../../../..'), path);
  return Boolean(location && (isAbsolute(location) || /^\.\.[\\/]/.test(location)));
}

export function loadAuthConfig(input: Record<string, unknown>, mode: string): AuthConfig | undefined {
  const origin = input.AUTH_ORIGIN;
  const secretFile = input.AUTH_SECRET_FILE;
  if (mode !== 'production' && origin === undefined && secretFile === undefined) return undefined;
  if (typeof origin !== 'string' || !externalPath(secretFile)) {
    throw new Error('Invalid authentication origin or secret file configuration.');
  }
  const url = URL.parse(origin);
  const localHttp = mode !== 'production' && url?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || url.origin !== origin || (url.protocol !== 'https:' && !localHttp)) {
    throw new Error('Invalid authentication origin. Use an HTTPS origin or local development loopback.');
  }
  const trustedProxies = typeof input.AUTH_TRUSTED_PROXIES === 'string'
    ? input.AUTH_TRUSTED_PROXIES.split(',').map((entry) => entry.trim()).filter(Boolean) : [];
  if (trustedProxies.some((address) => !isIP(address))) throw new Error('Invalid authentication proxy address.');

  let mail: AuthMailConfig;
  if (mode === 'production') {
    const sender = authEmailSchema.safeParse({ email: input.AUTH_MAIL_FROM });
    const keyFile = input.AUTH_BREVO_KEY_FILE;
    if (!sender.success || !externalPath(keyFile)) {
      throw new Error('Invalid production authentication mail configuration.');
    }
    mail = { transport: 'brevo', sender: sender.data.email, keyFile };
  } else {
    const directory = input.AUTH_MAIL_OUTBOX;
    if (!externalPath(directory)) throw new Error('A local authentication outbox outside the workspace is required.');
    mail = { transport: 'outbox', directory };
  }
  return {
    origin, secretFile, secureCookies: url.protocol === 'https:', trustedProxies, mail,
    invitationDirectLinksVerified: mail.transport === 'outbox' || input.AUTH_INVITATION_DIRECT_LINKS_VERIFIED === 'yes',
  };
}
