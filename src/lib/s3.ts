export interface R2PutOptions {
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
}

export interface R2ObjectSummary {
  key: string;
}

export interface R2ListResult {
  objects: R2ObjectSummary[];
  truncated: boolean;
  cursor?: string;
}

export interface R2BucketBinding {
  put(key: string, value: ArrayBuffer | ArrayBufferView | ReadableStream | string, options?: R2PutOptions): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: { cursor?: string; limit?: number; prefix?: string }): Promise<R2ListResult>;
}

interface CloudflareContextShape {
  env?: Record<string, unknown>;
}

const CLOUDFLARE_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');
const DEFAULT_PUBLIC_URL = 'https://media.shop.cepine.com';
const MAX_KEY_SIGNING_TTL_MS = 5 * 60 * 1000;
const encoder = new TextEncoder();

function getCloudflareEnv(): Record<string, unknown> | undefined {
  const ctx = (globalThis as Record<symbol, CloudflareContextShape | undefined>)[
    CLOUDFLARE_CONTEXT_SYMBOL
  ];
  return ctx?.env;
}

function readEnvVar(name: string): string {
  const cfEnv = getCloudflareEnv();
  const cfValue = cfEnv?.[name];
  const raw =
    typeof cfValue === 'string'
      ? cfValue
      : typeof process !== 'undefined' && process.env
        ? process.env[name]
        : undefined;

  if (!raw) return '';
  return raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}

export function getR2BucketBinding(): R2BucketBinding | null {
  const cfEnv = getCloudflareEnv();
  const candidate = cfEnv?.R2_BUCKET as Partial<R2BucketBinding> | undefined;
  if (
    candidate &&
    typeof candidate.put === 'function' &&
    typeof candidate.delete === 'function' &&
    typeof candidate.list === 'function'
  ) {
    return candidate as R2BucketBinding;
  }
  return null;
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeKeyPath(key: string): string {
  const normalized = key.replace(/^\/+/, '');
  if (!normalized) return '';
  return normalized.split('/').map(encodeRfc3986).join('/');
}

function getPublicBaseUrl(): string {
  const configured = readEnvVar('R2_PUBLIC_URL') || DEFAULT_PUBLIC_URL;
  return configured.replace(/\/+$/, '');
}

export function getPublicFileUrl(key: string): string {
  const baseUrl = getPublicBaseUrl();
  const encodedPath = encodeKeyPath(key);
  return encodedPath ? `${baseUrl}/${encodedPath}` : baseUrl;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

async function hmacSha256(
  keyBytes: Uint8Array<ArrayBuffer>,
  data: string
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, utf8Bytes(data));
  return new Uint8Array(sig);
}

async function sha256Hex(data: string | ArrayBuffer | ArrayBufferView): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer>;
  if (typeof data === 'string') {
    bytes = utf8Bytes(data);
  } else if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    bytes = new Uint8Array(new ArrayBuffer(view.byteLength));
    bytes.set(view);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(new Uint8Array(digest));
}

function getSigningSecret(): string {
  const candidates = [
    'R2_SECRET_ACCESS_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'FIREBASE_PRIVATE_KEY',
    'META_ACCESS_TOKEN',
    'DARAJA_CONSUMER_SECRET',
  ];
  for (const name of candidates) {
    const val = readEnvVar(name);
    if (val) return val;
  }
  throw new Error('No server-side secret available for upload token signing.');
}

function utf8Bytes(value: string): Uint8Array<ArrayBuffer> {
  const encoded = encoder.encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

export async function signUploadToken(
  key: string,
  fileType: string,
  expiresAtMs: number
): Promise<string> {
  const secret = getSigningSecret();
  const payload = `${key}\n${fileType}\n${expiresAtMs}`;
  const sig = await hmacSha256(utf8Bytes(secret), payload);
  return toHex(sig);
}

export async function verifyUploadToken(
  key: string,
  fileType: string,
  expiresAtMs: number,
  sigHex: string
): Promise<boolean> {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    return false;
  }
  const sigBytes = fromHex(sigHex);
  if (!sigBytes || sigBytes.byteLength !== 32) {
    return false;
  }

  try {
    const secret = getSigningSecret();
    const payload = `${key}\n${fileType}\n${expiresAtMs}`;
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      utf8Bytes(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify('HMAC', cryptoKey, sigBytes, utf8Bytes(payload));
  } catch {
    return false;
  }
}

function getS3FallbackConfig() {
  const accountId = readEnvVar('R2_ACCOUNT_ID');
  const endpoint =
    readEnvVar('R2_ENDPOINT') ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const accessKeyId = readEnvVar('R2_ACCESS_KEY_ID');
  const secretAccessKey = readEnvVar('R2_SECRET_ACCESS_KEY');
  const bucketName = readEnvVar('R2_BUCKET_NAME') || 'cepine-shop-media';

  if (!endpoint) {
    throw new Error('R2_ENDPOINT or R2_ACCOUNT_ID environment variable is not defined.');
  }
  if (!bucketName) {
    throw new Error('R2_BUCKET_NAME environment variable is not defined.');
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('R2_ACCESS_KEY_ID or R2_SECRET_ACCESS_KEY environment variable is not defined.');
  }

  const endpointHost = new URL(endpoint).host;
  return {
    endpointHost,
    accessKeyId,
    secretAccessKey,
    bucketName,
  };
}

function formatAmzDate(date: Date = new Date()): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate,
    dateStamp: amzDate.slice(0, 8),
  };
}

async function getAwsSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region = 'auto',
  service = 's3'
): Promise<Uint8Array<ArrayBuffer>> {
  const kDate = await hmacSha256(utf8Bytes(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function buildCanonicalQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

async function presignS3PutUrl(key: string, expiresInSeconds = 300): Promise<string> {
  const { endpointHost, accessKeyId, secretAccessKey, bucketName } = getS3FallbackConfig();
  const region = 'auto';
  const service = 's3';
  const host = `${bucketName}.${endpointHost}`;
  const encodedPath = encodeKeyPath(key);
  const canonicalUri = encodedPath ? `/${encodedPath}` : '/';
  const { amzDate, dateStamp } = formatAmzDate();
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const canonicalQuery = buildCanonicalQueryString({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresInSeconds),
    'X-Amz-SignedHeaders': 'host',
  });

  const canonicalHeaders = `host:${host}\n`;
  const signedHeaders = 'host';
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getAwsSigningKey(secretAccessKey, dateStamp, region, service);
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function signedS3Fetch(
  method: string,
  key: string,
  queryParams: Record<string, string> = {},
  body?: ArrayBuffer,
  contentType?: string
): Promise<Response> {
  const { endpointHost, accessKeyId, secretAccessKey, bucketName } = getS3FallbackConfig();
  const region = 'auto';
  const service = 's3';
  const host = `${bucketName}.${endpointHost}`;
  const encodedPath = encodeKeyPath(key);
  const canonicalUri = encodedPath ? `/${encodedPath}` : '/';
  const canonicalQuery = buildCanonicalQueryString(queryParams);
  const { amzDate, dateStamp } = formatAmzDate();
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const payloadHash = await sha256Hex(body ?? '');

  const canonicalHeaders = [
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
  ].join('\n') + '\n';
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getAwsSigningKey(secretAccessKey, dateStamp, region, service);
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const url = canonicalQuery
    ? `https://${host}${canonicalUri}?${canonicalQuery}`
    : `https://${host}${canonicalUri}`;

  const headers: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }

  return fetch(url, {
    method: method.toUpperCase(),
    headers,
    body,
  });
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export async function generatePresignedUploadUrl(
  fileName: string,
  fileType: string,
  requestOrigin?: string
) {
  const normalizedKey = fileName.replace(/^\/+/, '');
  const bucket = getR2BucketBinding();

  if (bucket && requestOrigin) {
    const exp = Date.now() + MAX_KEY_SIGNING_TTL_MS;
    const sig = await signUploadToken(normalizedKey, fileType, exp);
    const cleanOrigin = requestOrigin.replace(/\/+$/, '');
    const signedUrl =
      `${cleanOrigin}/api/upload?key=${encodeURIComponent(normalizedKey)}` +
      `&type=${encodeURIComponent(fileType)}&exp=${exp}&sig=${sig}`;

    return {
      signedUrl,
      fileUrl: getPublicFileUrl(normalizedKey),
    };
  }

  const signedUrl = await presignS3PutUrl(normalizedKey, 300);
  return {
    signedUrl,
    fileUrl: getPublicFileUrl(normalizedKey),
  };
}

export async function uploadBufferToStorage(
  key: string,
  body: ArrayBuffer,
  contentType: string
): Promise<void> {
  const normalizedKey = key.replace(/^\/+/, '');
  const bucket = getR2BucketBinding();

  if (bucket) {
    await bucket.put(normalizedKey, body, {
      httpMetadata: {
        contentType,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
    return;
  }

  const signedUrl = await presignS3PutUrl(normalizedKey, 300);
  const res = await fetch(signedUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
    },
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 fallback upload failed (${res.status}): ${errText}`);
  }
}

export async function deleteFileFromStorage(fileUrl: string) {
  const publicUrl = getPublicBaseUrl();

  try {
    const urlObj = new URL(fileUrl);
    const expectedHost = new URL(publicUrl).hostname.toLowerCase();

    if (urlObj.hostname.toLowerCase() !== expectedHost) {
      return;
    }

    const key = decodeURIComponent(urlObj.pathname.replace(/^\/+/, ''));
    if (!key) return;

    const bucket = getR2BucketBinding();
    if (bucket) {
      await bucket.delete(key);
      return;
    }

    const res = await signedS3Fetch('DELETE', key);
    if (!res.ok && res.status !== 404) {
      const errText = await res.text().catch(() => '');
      throw new Error(`R2 delete failed (${res.status}): ${errText}`);
    }
  } catch (error) {
    console.error(`Failed to delete R2 file ${fileUrl}:`, error);
  }
}

export async function listAllStorageFiles(): Promise<string[]> {
  const files: string[] = [];
  const bucket = getR2BucketBinding();

  if (bucket) {
    let cursor: string | undefined = undefined;
    do {
      const result = await bucket.list({ cursor });
      for (const obj of result.objects) {
        if (obj.key) {
          files.push(getPublicFileUrl(obj.key));
        }
      }
      cursor = result.truncated ? result.cursor : undefined;
    } while (cursor);
    return files;
  }

  let isTruncated = true;
  let continuationToken: string | undefined = undefined;

  while (isTruncated) {
    const queryParams: Record<string, string> = { 'list-type': '2' };
    if (continuationToken) {
      queryParams['continuation-token'] = continuationToken;
    }

    const res = await signedS3Fetch('GET', '', queryParams);
    const xml = await res.text();
    if (!res.ok) {
      throw new Error(`R2 list failed (${res.status}): ${xml}`);
    }

    const keyMatches = xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g);
    for (const match of keyMatches) {
      const key = decodeXmlEntities(match[1]);
      if (key) {
        files.push(getPublicFileUrl(key));
      }
    }

    const truncatedMatch = xml.match(/<IsTruncated>(true|false)<\/IsTruncated>/i);
    isTruncated = truncatedMatch?.[1]?.toLowerCase() === 'true';

    const tokenMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
    continuationToken = tokenMatch?.[1] ? decodeXmlEntities(tokenMatch[1]) : undefined;
  }

  return files;
}

// Backwards-compatible aliases
export const deleteFileFromS3 = deleteFileFromStorage;
export const listAllS3Files = listAllStorageFiles;
