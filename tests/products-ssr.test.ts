import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  _setSupabaseClientForTests,
  getServiceSupabase,
} from '../src/lib/supabase/server';
import { generateMetadata, default as ProductDetailPage } from '../src/app/products/[id]/page';
import { default as ProductsPage } from '../src/app/products/page';
import { GET as getProductRoute } from '../src/app/api/products/[id]/route';
import { getProduct, getProducts } from '../src/lib/api/products';

const CF_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');

const sampleDbProduct = {
  id: 'prod-123',
  merchant_id: 'merchant-1',
  name: 'Wireless Headphones <Pro>',
  price: 4500,
  cost_price: 2500,
  supplier_name: 'Internal Wholesale Supplier',
  sale_price: null,
  description: 'High-fidelity wireless headphones with active noise cancellation.',
  short_description: 'ANC Wireless Headphones',
  category: 'Electronics',
  stock: 12,
  sku: 'WH-123',
  currency: 'KES',
  image_urls: [
    'https://media.shop.cepine.com/headphones-main.webp',
    'https://media.shop.cepine.com/headphones-side.webp',
  ],
  colors: [],
  sizes: [],
  has_variants: true,
  product_variants: [
    {
      id: 'var-1',
      product_id: 'prod-123',
      name: 'Black / M',
      sku: 'WH-123-BLK-M',
      color: 'Black',
      size: 'M',
      attributes: [
        { name: 'Color', value: 'Black' },
        { name: 'Size', value: 'M' },
      ],
      price: 4500,
      stock: 5,
      image_url: 'https://media.shop.cepine.com/headphones-black.webp',
    },
    {
      id: 'var-2',
      product_id: 'prod-123',
      name: 'Silver / L',
      sku: 'WH-123-SLV-L',
      color: 'Silver',
      size: 'L',
      attributes: [
        { name: 'Color', value: 'Silver' },
        { name: 'Size', value: 'L' },
      ],
      price: 4800,
      stock: 7,
      image_url: 'https://media.shop.cepine.com/headphones-silver.webp',
    },
  ],
  product_reviews: [{ rating: 5 }, { rating: 4 }],
  users: {
    uid: 'merchant-1',
    first_name: 'Jane',
    last_name: 'Doe',
    store_name: 'JUJ4 Audio',
    merchant_status: 'approved',
    business_type: 'retail',
  },
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-02T10:00:00.000Z',
};

function createMockSupabase(rows: any[], error: any = null) {
  return {
    from() {
      const filters: Array<{ type: 'eq' | 'lte'; column: string; value: any }> = [];
      let limitCount: number | null = null;

      const applyFilters = () => {
        if (error) return [];
        let result = rows.filter((row) =>
          filters.every((f) => {
            if (f.type === 'eq') {
              return String(row[f.column]) === String(f.value);
            }
            if (f.type === 'lte') {
              return Number(row[f.column]) <= Number(f.value);
            }
            return true;
          })
        );
        if (limitCount !== null && limitCount > 0) {
          result = result.slice(0, limitCount);
        }
        return result;
      };

      const builder: any = {
        select() {
          return builder;
        },
        eq(column: string, value: any) {
          filters.push({ type: 'eq', column, value });
          return builder;
        },
        lte(column: string, value: any) {
          filters.push({ type: 'lte', column, value });
          return builder;
        },
        limit(n: number) {
          limitCount = n;
          return builder;
        },
        order() {
          return builder;
        },
        async maybeSingle() {
          if (error) {
            return { data: null, error };
          }
          const matched = applyFilters();
          return { data: matched[0] || null, error: null };
        },
        then(resolve: any, reject: any) {
          if (error) {
            return Promise.resolve({ data: null, error }).then(resolve, reject);
          }
          return Promise.resolve({ data: applyFilters(), error: null }).then(resolve, reject);
        },
      };

      return builder;
    },
  };
}

function createStrictWorkerFetch(
  fetchCalls: string[],
  handler?: (url: string, init?: RequestInit) => Promise<Response> | Response
) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    fetchCalls.push(url);

    // Reproduce Cloudflare Worker CustomRequest throwing on relative URLs
    if (!/^https?:\/\//i.test(url)) {
      throw new TypeError(`Invalid URL: ${url}`);
    }

    if (handler) {
      return handler(url, init);
    }

    throw new Error(`Unexpected fetch call during SSR: ${url}`);
  }) as typeof fetch;
}

describe('Product Detail & SSR Worker Safety', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    _setSupabaseClientForTests(null);
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    if (originalWebSocket === undefined) {
      delete (globalThis as any).WebSocket;
    } else {
      globalThis.WebSocket = originalWebSocket;
    }
    delete (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL];
  });

  it('renders generateMetadata and ProductDetailPage without calling fetch for an existing product', async () => {
    const fetchCalls: string[] = [];
    globalThis.fetch = createStrictWorkerFetch(fetchCalls);
    _setSupabaseClientForTests(createMockSupabase([sampleDbProduct]));

    const params = Promise.resolve({ id: 'prod-123' });
    const metadata = await generateMetadata({ params });

    assert.equal(metadata.title, 'Wireless Headphones <Pro> | JUJ4');
    assert.equal(metadata.description, 'ANC Wireless Headphones');
    assert.equal(
      metadata.alternates?.canonical,
      'https://juj4.cepine.com/products/prod-123'
    );
    assert.equal(
      (metadata.openGraph as any)?.url,
      'https://juj4.cepine.com/products/prod-123'
    );
    assert.equal(
      (metadata.openGraph as any)?.images?.[0]?.url,
      'https://media.shop.cepine.com/headphones-main.webp'
    );
    assert.equal(
      (metadata.twitter as any)?.images?.[0],
      'https://media.shop.cepine.com/headphones-main.webp'
    );

    const element: any = await ProductDetailPage({ params });
    assert.ok(element);
    const children = element.props?.children || [];
    assert.equal(children.length, 2);

    const jsonLdScript = children[0];
    assert.equal(jsonLdScript.type, 'script');
    const htmlPayload = jsonLdScript.props.dangerouslySetInnerHTML.__html as string;
    assert.ok(htmlPayload.includes('\\u003cPro>'));
    assert.ok(htmlPayload.includes('https://juj4.cepine.com/products/prod-123'));

    const clientEl = children[1];
    assert.equal(clientEl.props.productId, 'prod-123');
    assert.equal(clientEl.props.initialProduct.name, 'Wireless Headphones <Pro>');
    assert.equal(clientEl.props.initialProduct.costPrice, undefined);
    assert.equal(clientEl.props.initialProduct.supplierName, undefined);
    assert.deepEqual(clientEl.props.initialProduct.colors, ['Black', 'Silver']);
    assert.deepEqual(clientEl.props.initialProduct.sizes, ['M', 'L']);

    assert.equal(fetchCalls.length, 0);
  });

  it('returns Not Found metadata and triggers Next.js 404 for missing product IDs such as REDACTED', async () => {
    const fetchCalls: string[] = [];
    globalThis.fetch = createStrictWorkerFetch(fetchCalls);
    _setSupabaseClientForTests(createMockSupabase([sampleDbProduct]));

    const params = Promise.resolve({ id: 'REDACTED' });
    const metadata = await generateMetadata({ params });

    assert.equal(metadata.title, 'Product Not Found | JUJ4');
    assert.equal(metadata.description, 'The requested product could not be found.');

    await assert.rejects(
      () => ProductDetailPage({ params }),
      (err: any) => err?.digest === 'NEXT_HTTP_ERROR_FALLBACK;404'
    );

    assert.equal(fetchCalls.length, 0);
  });

  it('renders ProductsPage without calling fetch', async () => {
    const fetchCalls: string[] = [];
    globalThis.fetch = createStrictWorkerFetch(fetchCalls);
    _setSupabaseClientForTests(createMockSupabase([sampleDbProduct]));

    const element: any = await ProductsPage();
    assert.ok(element);
    assert.equal(element.props.initialProducts.length, 1);
    assert.equal(element.props.initialProducts[0].id, 'prod-123');
    assert.equal(fetchCalls.length, 0);
  });

  it('handles GET /api/products/[id] with derived variants, reviewStats, and 404s', async () => {
    _setSupabaseClientForTests(createMockSupabase([sampleDbProduct]));

    const okRes = await getProductRoute(
      new Request('https://juj4.cepine.com/api/products/prod-123'),
      { params: Promise.resolve({ id: 'prod-123' }) }
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.product.name, 'Wireless Headphones <Pro>');
    assert.equal(okData.product.costPrice, undefined);
    assert.equal(okData.product.supplierName, undefined);
    assert.deepEqual(okData.product.colors, ['Black', 'Silver']);
    assert.deepEqual(okData.product.sizes, ['M', 'L']);
    assert.deepEqual(okData.product.reviewStats, {
      totalReviews: 2,
      averageRating: 4.5,
    });

    const missingRes = await getProductRoute(
      new Request('https://juj4.cepine.com/api/products/REDACTED'),
      { params: Promise.resolve({ id: 'REDACTED' }) }
    );
    assert.equal(missingRes.status, 404);
    const missingData = await missingRes.json();
    assert.equal(missingData.error, 'Product not found');
  });

  it('always uses valid absolute URLs in getProduct and getProducts when window is undefined', async () => {
    const fetchCalls: string[] = [];
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.__NEXT_PRIVATE_ORIGIN;
    (process.env as any).NODE_ENV = 'production';

    globalThis.fetch = createStrictWorkerFetch(fetchCalls, async (url) => {
      if (url.includes('/api/products/a%20b%2Fc')) {
        return new Response(JSON.stringify({ product: { id: 1, name: 'Test Item' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/products?')) {
        return new Response(JSON.stringify({ products: [{ id: 1, name: 'Test Item' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    const single = await getProduct('a b/c');
    assert.equal(single.name, 'Test Item');

    const list = await getProducts({ category: 'Electronics', limit: 5 });
    assert.equal(list.length, 1);

    assert.deepEqual(fetchCalls, [
      'https://juj4.cepine.com/api/products/a%20b%2Fc',
      'https://juj4.cepine.com/api/products?limit=5&category=Electronics',
    ]);
  });

  it('reads Supabase credentials lazily from Cloudflare context and process.env', () => {
    _setSupabaseClientForTests(null);
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (typeof globalThis.WebSocket === 'undefined') {
      (globalThis as any).WebSocket = class MockWebSocket {};
    }

    // 1. Throws descriptive error when no credentials exist anywhere
    assert.throws(
      () => getServiceSupabase(),
      /Supabase server configuration is missing/
    );

    // 2. Reads lazily from Cloudflare request context env (stripping quotes)
    (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] = {
      env: {
        NEXT_PUBLIC_SUPABASE_URL: '"https://cf-context-test.supabase.co"',
        SUPABASE_SERVICE_ROLE_KEY: 'cf-service-role-key',
      },
    };
    const cfClient = getServiceSupabase();
    assert.ok(cfClient);

    // 3. Falls back to process.env when Cloudflare context is absent
    delete (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL];
    process.env.SUPABASE_URL = 'https://env-fallback-test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'env-service-role-key';
    const envClient = getServiceSupabase();
    assert.ok(envClient);
  });
});
