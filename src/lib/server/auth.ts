import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';

export type AppRole = 'customer' | 'merchant' | 'admin';

export interface VerifiedAuth {
  uid: string;
  email: string;
}

export interface VerifiedRoleAuth extends VerifiedAuth {
  role: AppRole;
  merchantStatus: string | null;
  isAdmin: boolean;
  isMerchant: boolean;
}

/**
 * Extracts and cryptographically verifies a Firebase Bearer ID token.
 * Returns null if the header is missing or invalid.
 */
export async function verifyRequestAuth(request: Request): Promise<VerifiedAuth | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return null;
  }

  try {
    const decoded = await verifyIdToken(token);
    const uid = typeof decoded.sub === 'string' ? decoded.sub : '';
    if (!uid) return null;
    const email = typeof decoded.email === 'string' ? decoded.email : '';
    return { uid, email };
  } catch {
    return null;
  }
}

/**
 * Enforces an authenticated Firebase ID token on an API route.
 */
export async function requireAuth(
  request: Request
): Promise<{ auth: VerifiedAuth; error?: never } | { auth?: never; error: NextResponse }> {
  const auth = await verifyRequestAuth(request);
  if (!auth) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  return { auth };
}

/**
 * Enforces authentication AND checks the user's authoritative role in Supabase.
 */
export async function requireRole(
  request: Request,
  allowedRoles: Array<'admin' | 'merchant'>
): Promise<{ auth: VerifiedRoleAuth; error?: never } | { auth?: never; error: NextResponse }> {
  const authResult = await requireAuth(request);
  if (authResult.error) {
    return authResult;
  }

  const supabase = getServiceSupabase();
  const { data: profile, error } = await supabase
    .from('users')
    .select('role, merchant_status')
    .eq('uid', authResult.auth.uid)
    .maybeSingle();

  if (error) {
    console.error('Error verifying user role:', error);
    return {
      error: NextResponse.json({ error: 'Failed to verify user permissions' }, { status: 500 }),
    };
  }

  const rawRole = (profile?.role || 'customer') as AppRole;
  const merchantStatus = (profile?.merchant_status as string | null) || null;
  const isAdmin = rawRole === 'admin';
  const isMerchant =
    rawRole === 'merchant' ||
    merchantStatus === 'approved' ||
    merchantStatus === 'verified';

  const hasAccess =
    (allowedRoles.includes('admin') && isAdmin) ||
    (allowedRoles.includes('merchant') && (isMerchant || isAdmin));

  if (!hasAccess) {
    return {
      error: NextResponse.json(
        { error: 'Forbidden: Insufficient permissions' },
        { status: 403 }
      ),
    };
  }

  return {
    auth: {
      ...authResult.auth,
      role: rawRole,
      merchantStatus,
      isAdmin,
      isMerchant,
    },
  };
}

/**
 * Constant-time UTF-8 string equality check to prevent timing attacks on webhook secrets/signatures.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Validates that a remote image URL is safe to fetch server-side (SSRF protection).
 * Blocks non-HTTPS protocols, loopback, private IP ranges, and link-local/cloud metadata hosts.
 */
export function isSafeExternalImageUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;

  // Block localhost and internal domains
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return false;
  }

  // Block IPv6 literals and loopback/private IPv4 ranges
  if (host.includes(':') || host.startsWith('[')) {
    return false;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Validates safe PostgREST identifier references (prevents filter injection).
 */
export function isSafeReferenceId(ref: string): boolean {
  return typeof ref === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(ref);
}

/**
 * Reads an environment variable from Cloudflare Workers context first, then process.env.
 */
export function readRuntimeEnv(name: string): string {
  const cfCtx = (globalThis as Record<symbol, { env?: Record<string, unknown> } | undefined>)[
    Symbol.for('__cloudflare-context__')
  ];
  const cfVal = cfCtx?.env?.[name];
  const raw =
    typeof cfVal === 'string'
      ? cfVal
      : typeof process !== 'undefined' && process.env
        ? process.env[name]
        : undefined;
  if (!raw) return '';
  return raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}
