import type { AuthEngine } from './auth-engine';
import { authBasePath } from './auth-engine';
import { authEmailSchema, registerSchema, resetPasswordSchema, signInSchema, verifyEmailSchema } from '@supplygrid/contracts';

function errorResponse(status: number, code: string) {
  return Response.json({ code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

// Allow the browser only the current-session projection and the logout result.
// The raw library response can include the database session token.
export function accountSummary(user: { id: string; name: string; email: string; emailVerified: boolean }) {
  return { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified };
}

async function parseJson(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') return;
  const reader = request.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let raw = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(raw + decoder.decode()) as unknown;
      bytes += value.length;
      if (bytes > 16_384) {
        await reader.cancel();
        return;
      }
      raw += decoder.decode(value, { stream: true });
    }
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

function authRequest(request: Request, body: object) {
  const headers = new Headers(request.headers);
  headers.delete('Content-Length');
  headers.set('Content-Type', 'application/json');
  return new Request(request.url, { method: 'POST', headers, body: JSON.stringify(body) });
}

export function createAuthHandler(auth: AuthEngine, origin: string) {
  const postRoutes = new Set(['/sign-out', '/sign-up/email', '/sign-in/email', '/send-verification-email',
    '/request-password-reset', '/reset-password', '/verify-email']);
  return async (request: Request) => {
    const path = new URL(request.url).pathname;
    const session = path === `${authBasePath}/get-session` && request.method === 'GET';
    const operation = path.slice(authBasePath.length);
    if (!session && (request.method !== 'POST' || !postRoutes.has(operation))) {
      return errorResponse(404, 'NOT_FOUND');
    }
    if (!session && request.headers.get('origin') !== origin) return errorResponse(403, 'INVALID_ORIGIN');

    try {
      let input = request;
      if (operation === '/sign-up/email') {
        const result = registerSchema.safeParse(await parseJson(request));
        if (!result.success) return errorResponse(400, 'VALIDATION_ERROR');
        const { name, email, password } = result.data;
        input = authRequest(request, { name, email, password });
      } else if (operation === '/sign-in/email') {
        const result = signInSchema.safeParse(await parseJson(request));
        if (!result.success) return errorResponse(400, 'VALIDATION_ERROR');
        input = authRequest(request, result.data);
      } else if (operation === '/sign-out') {
        input = authRequest(request, {});
      } else if (operation === '/request-password-reset' || operation === '/send-verification-email') {
        const result = authEmailSchema.safeParse(await parseJson(request));
        if (!result.success) return errorResponse(400, 'VALIDATION_ERROR');
        // Use the library's anonymous, non-enumerating path even if a browser has a session.
        const headers = new Headers(request.headers);
        headers.delete('Cookie');
        input = authRequest(new Request(request.url, { headers }), result.data);
      } else if (operation === '/reset-password') {
        const result = resetPasswordSchema.safeParse(await parseJson(request));
        if (!result.success) return errorResponse(400, 'VALIDATION_ERROR');
        const { token, newPassword } = result.data;
        input = authRequest(request, { token, newPassword });
      } else if (operation === '/verify-email') {
        const result = verifyEmailSchema.safeParse(await parseJson(request));
        if (!result.success) return errorResponse(400, 'VALIDATION_ERROR');
        const verify = new URL(request.url);
        verify.search = new URLSearchParams(result.data).toString();
        const headers = new Headers(request.headers);
        headers.delete('Content-Length');
        headers.delete('Content-Type');
        input = new Request(verify, { headers });
      }
      const response = await auth.handler(input);
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      headers.delete('Content-Length');
      headers.delete('Content-Encoding');
      if (!response.ok) {
        const code = response.status === 429 ? 'RATE_LIMITED'
          : operation === '/sign-in/email' && response.status === 401 ? 'INVALID_CREDENTIALS'
          : ['/verify-email', '/reset-password'].includes(operation) && response.status === 400 ? 'INVALID_LINK'
          : 'AUTH_REQUEST_FAILED';
        return Response.json({ code }, { status: response.status, headers });
      }
      if (!session) return Response.json({ success: true }, { status: response.status, headers });
      const result = await response.json() as Awaited<ReturnType<AuthEngine['api']['getSession']>>;
      return Response.json(result ? {
        user: accountSummary(result.user),
        session: { id: result.session.id, expiresAt: result.session.expiresAt },
      } : null, { status: response.status, headers });
    } catch {
      return errorResponse(500, 'AUTH_REQUEST_FAILED');
    }
  };
}
