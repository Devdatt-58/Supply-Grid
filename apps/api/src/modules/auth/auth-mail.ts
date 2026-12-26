import { createHmac, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { claimVerificationEmail, type Database } from '@supplygrid/database';
import { logger } from '../../http/logger';
import type { AuthConfig, AuthMailConfig } from './auth-config';

type Purpose = 'verify' | 'reset';
type Message = { to: string; link: string; subject: string; purpose: Purpose };

async function createTransport(config: AuthMailConfig): Promise<(message: Message) => Promise<void>> {
  if (config.transport === 'outbox') {
    const { directory } = config;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o077))) {
      throw new Error('The local authentication outbox requires a private directory.');
    }
    return async (message) => {
      await writeFile(join(directory, `${randomUUID()}.json`), JSON.stringify(message), { flag: 'wx', mode: 0o600 });
    };
  }
  const apiKey = (await readFile(config.keyFile, 'utf8')).trim();
  if (!apiKey || /\s/.test(apiKey)) throw new Error('Invalid authentication provider credentials.');
  return async (message) => {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        sender: { email: config.sender, name: 'SupplyGrid' },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: `${message.subject}\n\n${message.link}\n\nIf you did not request this, ignore this message.`,
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Authentication mail delivery failed.');
  };
}

export async function createAuthMail(db: Database, config: AuthConfig, secret: string) {
  const deliver = await createTransport(config.mail);
  return async (purpose: Purpose, email: string, token: string) => {
    // The response is independent of whether the address exists or delivery succeeds.
    void (async () => {
      if (purpose === 'verify') {
        const key = 'verification-email:' + createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex');
        if (!await claimVerificationEmail(db, key)) return;
      }
      const link = new URL(purpose === 'verify' ? '/verify-email' : '/reset-password', config.origin);
      link.hash = new URLSearchParams({ token }).toString();
      await deliver({
        to: email, purpose, link: link.href,
        subject: purpose === 'verify' ? 'Verify your SupplyGrid email' : 'Reset your SupplyGrid password',
      });
    })().catch(() => logger.warn({ event: 'auth.mail.failed', purpose }));
  };
}
