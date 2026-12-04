import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  generatePresignedUploadUrl,
  deleteFileFromStorage,
  listAllStorageFiles,
  signUploadToken,
  type R2BucketBinding,
  type R2PutOptions,
} from '../src/lib/s3';
import { PUT } from '../src/app/api/upload/route';

const CF_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');

interface StoredObject {
  body: ArrayBuffer;
  options?: R2PutOptions;
}

function createMockR2Bucket() {
  const store = new Map<string, StoredObject>();

  const bucket: R2BucketBinding = {
    async put(key, value, options) {
      let buf: ArrayBuffer;
      if (value instanceof ArrayBuffer) {
        buf = value;
      } else if (ArrayBuffer.isView(value)) {
        buf = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer;
      } else if (typeof value === 'string') {
        buf = new TextEncoder().encode(value).buffer;
      } else {
        buf = await new Response(value).arrayBuffer();
      }
      store.set(key, { body: buf, options });
      return { key };
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    },
    async list() {
      return {
        objects: Array.from(store.keys()).map((key) => ({ key })),
        truncated: false,
      };
    },
  };

  return { bucket, store };
}

describe('Cloudflare R2 Storage & Upload Handler', () => {
  const originalEnvSnapshot = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ENDPOINT: process.env.R2_ENDPOINT,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
  };

  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL];
    for (const [k, v] of Object.entries(originalEnvSnapshot)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it('supports same-origin presign, PUT upload, list, and delete with R2_BUCKET binding', async () => {
    const { bucket, store } = createMockR2Bucket();
    (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] = {
      env: {
        R2_BUCKET: bucket,
        R2_PUBLIC_URL: 'https://media.shop.cepine.com',
        R2_SECRET_ACCESS_KEY: 'test-signing-secret',
      },
    };

    const { signedUrl, fileUrl } = await generatePresignedUploadUrl(
      'products/photo test.png',
      'image/png',
      'https://juj4.cepine.com'
    );

    assert.ok(signedUrl.startsWith('https://juj4.cepine.com/api/upload?'));
    assert.equal(fileUrl, 'https://media.shop.cepine.com/products/photo%20test.png');

    const payload = new Uint8Array([137, 80, 78, 71]);
    const putReq = new Request(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: payload,
    });
    const putRes = await PUT(putReq);
    assert.equal(putRes.status, 200);
    const putJson = (await putRes.json()) as { fileUrl: string };
    assert.equal(putJson.fileUrl, fileUrl);

    assert.equal(store.size, 1);
    assert.equal(
      store.get('products/photo test.png')?.options?.httpMetadata?.contentType,
      'image/png'
    );

    const listed = await listAllStorageFiles();
    assert.deepEqual(listed, [fileUrl]);

    await deleteFileFromStorage(fileUrl);
    const afterDelete = await listAllStorageFiles();
    assert.deepEqual(afterDelete, []);
  });

  it('rejects expired or tampered signatures with 401 and disallowed MIME types with 400', async () => {
    const { bucket } = createMockR2Bucket();
    (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] = {
      env: {
        R2_BUCKET: bucket,
        R2_PUBLIC_URL: 'https://media.shop.cepine.com',
        R2_SECRET_ACCESS_KEY: 'test-signing-secret',
      },
    };

    const expiredExp = Date.now() - 10_000;
    const expiredSig = await signUploadToken('img.jpg', 'image/jpeg', expiredExp);
    const expiredReq = new Request(
      `https://juj4.cepine.com/api/upload?key=img.jpg&type=image%2Fjpeg&exp=${expiredExp}&sig=${expiredSig}`,
      { method: 'PUT', body: new Uint8Array([1, 2, 3]) }
    );
    const expiredRes = await PUT(expiredReq);
    assert.equal(expiredRes.status, 401);

    const { signedUrl } = await generatePresignedUploadUrl(
      'img.jpg',
      'image/jpeg',
      'https://juj4.cepine.com'
    );
    const tamperedUrl = new URL(signedUrl);
    const origSig = tamperedUrl.searchParams.get('sig')!;
    const badSig = (origSig[0] === 'a' ? 'b' : 'a') + origSig.slice(1);
    tamperedUrl.searchParams.set('sig', badSig);

    const tamperedRes = await PUT(
      new Request(tamperedUrl.toString(), {
        method: 'PUT',
        body: new Uint8Array([1, 2, 3]),
      })
    );
    assert.equal(tamperedRes.status, 401);

    const badMimeRes = await PUT(
      new Request(
        `https://juj4.cepine.com/api/upload?key=img.svg&type=image%2Fsvg%2Bxml&exp=${Date.now() + 60_000}&sig=${origSig}`,
        { method: 'PUT', body: new Uint8Array([1, 2, 3]) }
      )
    );
    assert.equal(badMimeRes.status, 400);
  });

  it('falls back to Web Crypto AWS SigV4 presigned URL when R2_BUCKET binding is absent', async () => {
    process.env.R2_ACCOUNT_ID = '39e34bbaefe5495583fa6ce9e52ca9a2';
    process.env.R2_ENDPOINT = 'https://39e34bbaefe5495583fa6ce9e52ca9a2.r2.cloudflarestorage.com';
    process.env.R2_ACCESS_KEY_ID = 'test-access-key';
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
    process.env.R2_BUCKET_NAME = 'cepine-shop-media';
    process.env.R2_PUBLIC_URL = 'https://media.shop.cepine.com';

    const { signedUrl, fileUrl } = await generatePresignedUploadUrl(
      'fallback-test.webp',
      'image/webp',
      'http://localhost:3000'
    );

    const parsed = new URL(signedUrl);
    assert.equal(
      parsed.hostname,
      'cepine-shop-media.39e34bbaefe5495583fa6ce9e52ca9a2.r2.cloudflarestorage.com'
    );
    assert.equal(parsed.pathname, '/fallback-test.webp');
    assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
    assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host');
    assert.match(parsed.searchParams.get('X-Amz-Signature') || '', /^[0-9a-f]{64}$/);
    assert.equal(fileUrl, 'https://media.shop.cepine.com/fallback-test.webp');
  });
});
