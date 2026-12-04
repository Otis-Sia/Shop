import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// Initialize the Redis client and Rate Limiter conditionally
const hasUpstashKeys = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN;

let ratelimit: Ratelimit | null = null;

if (hasUpstashKeys) {
  const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  });

  ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(60, '10 s'),
    analytics: true,
  });
}

// External payment/catalog webhook routes authenticate via HMAC/secrets and must not be dropped by IP rate limits
const WEBHOOK_EXEMPT_PATHS = [
  '/api/mpesa/callback',
  '/api/mpesa/c2b/confirmation',
  '/api/mpesa/c2b/validation',
  '/api/pesapal/ipn',
  '/api/meta/webhook',
];

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (pathname === '/api/upload' && request.method === 'PUT') {
    return NextResponse.next();
  }

  if (WEBHOOK_EXEMPT_PATHS.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  // If the Upstash keys are missing, bypass rate limiting cleanly
  if (!ratelimit) {
    return NextResponse.next();
  }

  // Prefer Cloudflare's authoritative client IP header, falling back to first X-Forwarded-For IP
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  const forwardedIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = cfIp || forwardedIp || '127.0.0.1';

  try {
    const { success, limit, reset, remaining } = await ratelimit.limit(ip);

    if (!success) {
      return new NextResponse('Too Many Requests', {
        status: 429,
        headers: {
          'X-RateLimit-Limit': limit.toString(),
          'X-RateLimit-Remaining': remaining.toString(),
          'X-RateLimit-Reset': reset.toString(),
        },
      });
    }

    const response = NextResponse.next();
    response.headers.set('X-RateLimit-Limit', limit.toString());
    response.headers.set('X-RateLimit-Remaining', remaining.toString());
    response.headers.set('X-RateLimit-Reset', reset.toString());

    return response;
  } catch (error) {
    console.error('Rate limiting error:', error);
    return NextResponse.next();
  }
}

export const config = {
  matcher: '/api/:path*',
};
