import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { resolveEffectiveUnitPrice, isSaleActive } from '../src/lib/pricing/resolve-price';
import {
  constantTimeEqual,
  isSafeExternalImageUrl,
  isSafeReferenceId,
} from '../src/lib/server/auth';
import { GET as getOrderById } from '../src/app/api/orders/[id]/route';
import { POST as createV1Product } from '../src/app/api/v1/products/route';
import { PUT as updateV1Product, DELETE as deleteV1Product } from '../src/app/api/v1/products/[id]/route';
import { POST as aiAnalyze } from '../src/app/api/admin/products/ai-analyze/route';
import { POST as aiDetails } from '../src/app/api/admin/products/ai-details/route';
import { POST as marketPrice } from '../src/app/api/admin/products/market-price/route';
import { POST as searchImages } from '../src/app/api/admin/products/search-images/route';
import { POST as cleanupImages } from '../src/app/api/admin/cleanup-images/route';
import { GET as metaDebug } from '../src/app/api/meta/debug/route';
import { GET as mpesaQuery } from '../src/app/api/mpesa/query/route';
import { GET as metaWebhookGet, POST as metaWebhookPost } from '../src/app/api/meta/webhook/route';
import { POST as subscribersPost } from '../src/app/api/subscribers/route';
import { POST as contactPost } from '../src/app/api/contact/route';

describe('Canonical Pricing Resolver', () => {
  it('returns base price when no discount or salePrice is set', () => {
    const res = resolveEffectiveUnitPrice({ price: 2500 });
    assert.equal(res.unitPrice, 2500);
    assert.equal(res.originalPrice, 2500);
    assert.equal(res.hasDiscount, false);
    assert.equal(res.savings, 0);
  });

  it('applies active salePrice when inside date window', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const res = resolveEffectiveUnitPrice({
      price: 5000,
      salePrice: 3750,
      saleStartDate: '2026-06-01T00:00:00Z',
      saleEndDate: '2026-06-30T23:59:59Z',
      discount: 10,
      now,
    });
    assert.equal(res.unitPrice, 3750);
    assert.equal(res.originalPrice, 5000);
    assert.equal(res.hasDiscount, true);
    assert.equal(res.savings, 1250);
    assert.equal(res.discountPercent, 25);
  });

  it('ignores expired salePrice and falls back to discount percentage', () => {
    const now = new Date('2026-07-15T12:00:00Z');
    assert.equal(isSaleActive('2026-06-01T00:00:00Z', '2026-06-30T23:59:59Z', now), false);

    const res = resolveEffectiveUnitPrice({
      price: 5000,
      salePrice: 3750,
      saleStartDate: '2026-06-01T00:00:00Z',
      saleEndDate: '2026-06-30T23:59:59Z',
      discount: 10,
      now,
    });
    assert.equal(res.unitPrice, 4500);
    assert.equal(res.discountPercent, 10);
  });

  it('uses custom variant price override without clobbering it with product salePrice', () => {
    const res = resolveEffectiveUnitPrice({
      price: 2000,
      salePrice: 1500,
      variantPrice: 3200,
      discount: 0,
    });
    assert.equal(res.unitPrice, 3200);
    assert.equal(res.originalPrice, 3200);
    assert.equal(res.hasDiscount, false);
  });

  it('handles zero or invalid prices safely', () => {
    const res = resolveEffectiveUnitPrice({ price: 0, salePrice: -10, discount: 50 });
    assert.equal(res.unitPrice, 0);
    assert.equal(res.hasDiscount, false);
  });
});

describe('Security Helper Utilities', () => {
  it('constantTimeEqual compares strings accurately', () => {
    assert.equal(constantTimeEqual('secret-token-123', 'secret-token-123'), true);
    assert.equal(constantTimeEqual('secret-token-123', 'secret-token-124'), false);
    assert.equal(constantTimeEqual('short', 'longer-string'), false);
  });

  it('isSafeExternalImageUrl blocks SSRF vectors and allows valid HTTPS hosts', () => {
    assert.equal(isSafeExternalImageUrl('https://media.shop.cepine.com/products/shoe.webp'), true);
    assert.equal(isSafeExternalImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg'), true);

    assert.equal(isSafeExternalImageUrl('http://media.shop.cepine.com/products/shoe.webp'), false);
    assert.equal(isSafeExternalImageUrl('https://localhost/image.png'), false);
    assert.equal(isSafeExternalImageUrl('https://127.0.0.1/image.png'), false);
    assert.equal(isSafeExternalImageUrl('https://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafeExternalImageUrl('https://10.0.0.5/internal.png'), false);
    assert.equal(isSafeExternalImageUrl('https://192.168.1.10/internal.png'), false);
    assert.equal(isSafeExternalImageUrl('https://172.16.0.1/internal.png'), false);
    assert.equal(isSafeExternalImageUrl('https://100.64.0.1/internal.png'), false);
    assert.equal(isSafeExternalImageUrl('https://[::1]/internal.png'), false);
    assert.equal(isSafeExternalImageUrl('https://user:pass@media.shop.cepine.com/img.png'), false);
    assert.equal(isSafeExternalImageUrl('not-a-url'), false);
  });

  it('isSafeReferenceId rejects PostgREST filter injection payloads', () => {
    assert.equal(isSafeReferenceId('ws_CO_01012026120000123456'), true);
    assert.equal(isSafeReferenceId('550e8400-e29b-41d4-a716-446655440000'), true);

    assert.equal(isSafeReferenceId('abc,id.eq.1'), false);
    assert.equal(isSafeReferenceId('abc.or(id.neq.0)'), false);
    assert.equal(isSafeReferenceId(''), false);
  });
});

describe('API Route Security Guards', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects unauthenticated access to protected order and payment query routes', async () => {
    const orderRes = await getOrderById(
      new Request('https://juj4.cepine.com/api/orders/order-123'),
      { params: Promise.resolve({ id: 'order-123' }) }
    );
    assert.equal(orderRes.status, 401);

    const mpesaRes = await mpesaQuery(
      new Request('https://juj4.cepine.com/api/mpesa/query?checkoutId=chk-123')
    );
    assert.equal(mpesaRes.status, 401);
  });

  it('rejects unauthenticated mutations on /api/v1/products', async () => {
    const postRes = await createV1Product(
      new Request('https://juj4.cepine.com/api/v1/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Test' }),
      })
    );
    assert.equal(postRes.status, 401);

    const putRes = await updateV1Product(
      new Request('https://juj4.cepine.com/api/v1/products/123', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Updated' }),
      }),
      { params: Promise.resolve({ id: '123' }) }
    );
    assert.equal(putRes.status, 401);

    const delRes = await deleteV1Product(
      new Request('https://juj4.cepine.com/api/v1/products/123', { method: 'DELETE' }),
      { params: Promise.resolve({ id: '123' }) }
    );
    assert.equal(delRes.status, 401);
  });

  it('rejects unauthenticated access to admin AI, image, cleanup, and Meta debug endpoints', async () => {
    const reqInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    };

    assert.equal((await aiAnalyze(new Request('https://juj4.cepine.com/api/admin/products/ai-analyze', reqInit))).status, 401);
    assert.equal((await aiDetails(new Request('https://juj4.cepine.com/api/admin/products/ai-details', reqInit))).status, 401);
    assert.equal((await marketPrice(new Request('https://juj4.cepine.com/api/admin/products/market-price', reqInit))).status, 401);
    assert.equal((await searchImages(new Request('https://juj4.cepine.com/api/admin/products/search-images', reqInit))).status, 401);
    assert.equal((await cleanupImages(new Request('https://juj4.cepine.com/api/admin/cleanup-images', reqInit))).status, 401);
    assert.equal((await metaDebug(new Request('https://juj4.cepine.com/api/meta/debug'))).status, 401);
  });

  it('enforces HMAC-SHA256 signature verification and configured verify token on Meta webhook', async () => {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    const unconfiguredGet = await metaWebhookGet(
      new Request('https://juj4.cepine.com/api/meta/webhook?hub.mode=subscribe&hub.verify_token=test&hub.challenge=123')
    );
    assert.equal(unconfiguredGet.status, 503);

    delete process.env.META_APP_SECRET;
    const unconfiguredPost = await metaWebhookPost(
      new Request('https://juj4.cepine.com/api/meta/webhook', {
        method: 'POST',
        body: JSON.stringify({ object: 'product_catalog', entry: [] }),
      })
    );
    assert.equal(unconfiguredPost.status, 503);

    process.env.META_APP_SECRET = 'test-app-secret';
    const forgedPost = await metaWebhookPost(
      new Request('https://juj4.cepine.com/api/meta/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
        body: JSON.stringify({ object: 'product_catalog', entry: [] }),
      })
    );
    assert.equal(forgedPost.status, 401);
  });

  it('validates email format on /api/subscribers and /api/contact', async () => {
    const subRes = await subscribersPost(
      new Request('https://juj4.cepine.com/api/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email' }),
      })
    );
    assert.equal(subRes.status, 400);

    const contactRes = await contactPost(
      new Request('https://juj4.cepine.com/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Jane', email: 'bad-email', message: 'Hello' }),
      })
    );
    assert.equal(contactRes.status, 400);
  });
});
