import { MetadataRoute } from 'next';
import { getServerProducts } from '@/lib/server/products';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://juj4.cepine.com').replace(/\/+$/, '');
  const nowIso = new Date().toISOString();

  const staticRoutes: MetadataRoute.Sitemap = [
    '',
    '/products',
    '/contact',
    '/terms',
    '/privacy',
    '/cookies',
    '/returns',
  ].map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified: nowIso,
    changeFrequency: 'daily' as const,
    priority: route === '' ? 1 : 0.8,
  }));

  try {
    const products = await getServerProducts();

    const productRoutes: MetadataRoute.Sitemap = products.map((product) => {
      let lastModified = nowIso;
      const rawDate = product.updatedAt || product.createdAt;

      if (rawDate) {
        try {
          const parsed =
            typeof rawDate === 'object' && 'toDate' in (rawDate as any)
              ? (rawDate as any).toDate()
              : new Date(rawDate as string | number);
          if (!Number.isNaN(parsed.getTime())) {
            lastModified = parsed.toISOString();
          }
        } catch {
          lastModified = nowIso;
        }
      }

      return {
        url: `${baseUrl}/products/${encodeURIComponent(String(product.id))}`,
        lastModified,
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      };
    });

    return [...staticRoutes, ...productRoutes];
  } catch {
    return staticRoutes;
  }
}
