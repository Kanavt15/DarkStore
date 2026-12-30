import { NextResponse, type NextRequest } from 'next/server';

const PAYMENT_API = 'https://api.razorpay.com';
const PAYMENT_LOG = 'https://lumberjack.razorpay.com';
const PAYMENT_WINDOW = `${PAYMENT_API} https://checkout.razorpay.com`;

/**
 * What a page may load and run. Scripts need the page's own nonce, or have to be loaded by
 * one that has it, which is how Razorpay's gets in. Text that somebody manages to smuggle
 * into a page therefore never runs as code.
 */
function contentPolicy(nonce: string): string {
  const isDev = process.env.NODE_ENV === 'development';
  return [
    "default-src 'self'",
    // In development React rebuilds server errors with eval, and styles are inserted as text.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self' ${PAYMENT_API} ${PAYMENT_LOG}`,
    `frame-src ${PAYMENT_WINDOW}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const policy = contentPolicy(Buffer.from(crypto.randomUUID()).toString('base64'));
  // Next.js reads the nonce from the request, and puts it on the scripts it writes.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

/** Pages only. The API sets its own policy, and files need none. */
export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static|_next/image).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
