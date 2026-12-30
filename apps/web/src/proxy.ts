import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV !== 'production') return NextResponse.next();

  const nonce = randomBytes(18).toString('base64');
  const connections = new Set(["'self'"]);
  const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN) : undefined;
  if (publicOrigin?.protocol === 'https:') connections.add(`wss://${publicOrigin.host}`);

  const isLocalPreview = (url: URL) =>
    url.protocol === 'http:' && url.port === '3000' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  // A local Next build uses the separate API port for both sync and presence.
  if (isLocalPreview(new URL(request.url)) && (!publicOrigin || isLocalPreview(publicOrigin))) {
    connections.add('ws://127.0.0.1:3388');
    connections.add('ws://localhost:3388');
  }

  const syncUrl = process.env.NEXT_PUBLIC_SYNC_URL;
  if (syncUrl && /^wss:\/\//i.test(syncUrl)) connections.add(new URL(syncUrl).origin);
  if (process.env.NEXT_PUBLIC_GA_ENABLED === 'true') {
    connections.add('https://*.google-analytics.com');
    connections.add('https://*.analytics.google.com');
    connections.add('https://*.googletagmanager.com');
  }
  const policy = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'", // The editor applies formatting and caret styles at runtime.
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${[...connections].join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('X-Frame-Options', 'DENY');
  return response;
}

export const config = {
  matcher: ['/((?!api/|_next/static/|_next/image/|favicon\\.ico$).*)'],
};
