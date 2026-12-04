import { Product } from '@/lib/data/products-data';
import { auth } from '@/lib/firebase';

export type { Product };

export interface ProductFilters {
  keyword?: string;
  maxPrice?: number;
  limit?: number;
  category?: string;
  adminId?: string;

  newArrivals?: boolean;
  includeUnapproved?: boolean;
}

// In-memory cache for rapid client-side navigation
const cache: Record<string, { data: Product[]; timestamp: number }> = {};
const CACHE_TTL = 30000; // 30 seconds

const getApiBaseUrl = (): string => {
  if (typeof window !== 'undefined') {
    return '';
  }

  const origin =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.__NEXT_PRIVATE_ORIGIN ||
    (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : 'https://juj4.cepine.com');

  return origin.replace(/\/+$/, '');
};

export const getProducts = async (filters: ProductFilters = {}): Promise<Product[]> => {
  try {
    const params = new URLSearchParams();
    if (filters.keyword) params.append('keyword', filters.keyword);
    if (filters.maxPrice) params.append('maxPrice', filters.maxPrice.toString());
    if (filters.limit) params.append('limit', filters.limit.toString());
    if (filters.category) params.append('category', filters.category);
    if (filters.adminId) params.append('adminId', filters.adminId);

    if (filters.newArrivals) params.append('newArrivals', 'true');
    if (filters.includeUnapproved) params.append('includeUnapproved', 'true');

    const query = params.toString();
    const currentUid = typeof window !== 'undefined' ? auth.currentUser?.uid || '' : '';
    const cacheKey = `${currentUid}:${query || 'all'}`;
    
    // Check client cache if running in browser
    if (typeof window !== 'undefined' && cache[cacheKey]) {
      if (Date.now() - cache[cacheKey].timestamp < CACHE_TTL) {
        return cache[cacheKey].data;
      }
    }

    const headers: Record<string, string> = {};
    if (typeof window !== 'undefined' && auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
      } catch {
        // Proceed unauthenticated if token unavailable
      }
    }

    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/api/products${query ? `?${query}` : ''}`;

    const res = await fetch(url, { headers });
    if (res.ok) {
      const data = await res.json();
      const products = (data.products || []) as Product[];
      
      // Store in client cache
      if (typeof window !== 'undefined') {
        cache[cacheKey] = { data: products, timestamp: Date.now() };
      }
      
      return products;
    }
    return [];
  } catch (error) {
    console.error('Error fetching products from API:', error);
    return [];
  }
};

export const getCategories = async (): Promise<string[]> => {
  const products = await getProducts();
  return Array.from(new Set(products.map(p => p.category))).filter(Boolean) as string[];
};

export const getAvailableTags = async (): Promise<string[]> => {
  const products = await getProducts();
  const tags = new Set<string>();
  products.forEach(p => {
    if (p.tags && Array.isArray(p.tags)) {
      p.tags.forEach(t => tags.add(t));
    }
  });
  return Array.from(tags);
};

export const getProduct = async (id: number | string): Promise<Product> => {
  const headers: Record<string, string> = {};
  if (typeof window !== 'undefined' && auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    } catch {
      // Proceed unauthenticated
    }
  }
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/products/${encodeURIComponent(String(id))}`, { headers });
  if (res.ok) {
    const data = await res.json();
    if (data.product) return data.product as Product;
  }
  throw new Error('Product not found');
};
