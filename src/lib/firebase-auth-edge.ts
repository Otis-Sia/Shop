import * as jose from 'jose';
import { readRuntimeEnv } from '@/lib/server/auth';

// Cache for Google's public certificates
let cachedPublicKeys: Record<string, string> | null = null;
let keysExpiryTime = 0;
const cachedCryptoKeys = new Map<string, CryptoKey>();

// Fetch Google's public keys with in-memory TTL caching
const getGooglePublicKeys = async (forceRefresh = false): Promise<Record<string, string>> => {
  const now = Date.now();
  if (!forceRefresh && cachedPublicKeys && now < keysExpiryTime) {
    return cachedPublicKeys;
  }

  const response = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!response.ok) {
    // If we have stale keys in memory and Google fails, fallback to stale keys
    if (cachedPublicKeys) {
      return cachedPublicKeys;
    }
    throw new Error('Failed to fetch Google public keys');
  }

  // Parse cache-control max-age
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;

  const keys = (await response.json()) as Record<string, string>;
  cachedPublicKeys = keys;
  keysExpiryTime = now + maxAgeSeconds * 1000;
  cachedCryptoKeys.clear();

  return keys;
};

// Convert x509 cert to CryptoKey with caching
const importPublicKey = async (kid: string, pem: string): Promise<CryptoKey> => {
  const cached = cachedCryptoKeys.get(kid);
  if (cached) {
    return cached;
  }
  const key = await jose.importX509(pem, 'RS256');
  cachedCryptoKeys.set(kid, key);
  return key;
};

export const verifyIdToken = async (token: string) => {
  const projectId =
    readRuntimeEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID') || readRuntimeEnv('FIREBASE_PROJECT_ID');
  if (!projectId) {
    throw new Error('Firebase Project ID is not configured.');
  }

  // Get token header to find the kid
  const decodedHeader = jose.decodeProtectedHeader(token);
  const kid = decodedHeader.kid;
  if (!kid) {
    throw new Error('No kid found in token header.');
  }

  // Fetch public keys; force-refresh once if Google rotated keys before cache TTL expired
  let publicKeys = await getGooglePublicKeys();
  let publicKeyPem = publicKeys[kid];

  if (!publicKeyPem) {
    publicKeys = await getGooglePublicKeys(true);
    publicKeyPem = publicKeys[kid];
  }

  if (!publicKeyPem) {
    throw new Error('Public key not found for the given kid.');
  }

  // Import public key
  const publicKey = await importPublicKey(kid, publicKeyPem);

  // Verify the token
  const { payload } = await jose.jwtVerify(token, publicKey, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ['RS256'],
  });

  return payload;
};
