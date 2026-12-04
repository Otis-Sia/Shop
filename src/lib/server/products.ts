import { cache } from 'react';
import { getServiceSupabase } from '@/lib/supabase/server';
import { Product } from '@/lib/data/products-data';
import { ProductFilters } from '@/lib/api/products';

export interface ServerProductFilters extends ProductFilters {
  supplier?: string;
}

export const mapDbProductToProduct = (
  p: any,
  variants: any[] = [],
  merchantProfile: any = null
): Product => {
  const imageUrls = Array.isArray(p.image_urls) ? p.image_urls : [];
  const primaryImage = imageUrls.length > 0 ? imageUrls[0] : (p.image_url || '');
  const additionalImages = imageUrls.length > 1 ? imageUrls.slice(1) : [];

  let merchantName: string | undefined;
  let merchantStatus: Product['merchantStatus'] | undefined;
  let merchantInfo: string | undefined;

  if (merchantProfile) {
    merchantName =
      merchantProfile.store_name ||
      (merchantProfile.first_name
        ? `${merchantProfile.first_name} ${merchantProfile.last_name || ''}`.trim()
        : undefined);
    merchantStatus = merchantProfile.merchant_status;
    merchantInfo = merchantProfile.business_type
      ? `${merchantProfile.business_type} seller`
      : undefined;
  }

  const mappedVariants = (Array.isArray(variants) ? variants : []).map((v: any, idx: number) => {
    const color =
      v.color ||
      (Array.isArray(v.attributes)
        ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'color')?.value
        : '') ||
      '';
    const size =
      v.size ||
      (Array.isArray(v.attributes)
        ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'size')?.value
        : '') ||
      '';
    const attrValues = Array.isArray(v.attributes)
      ? v.attributes.map((a: any) => a.value).filter(Boolean)
      : [];
    const fallbackName =
      attrValues.length > 0
        ? attrValues.join(' / ')
        : [color, size].filter(Boolean).join(' / ');
    const name =
      v.name && !v.name.toLowerCase().startsWith('option ')
        ? v.name
        : fallbackName || `Variant ${idx + 1}`;

    return {
      id: v.id,
      productId: v.product_id,
      name,
      sku: v.sku || '',
      size,
      color,
      attributes: v.attributes || [],
      price: Number(v.price || 0),
      compareAtPrice:
        v.compare_at_price !== null && v.compare_at_price !== undefined
          ? Number(v.compare_at_price)
          : undefined,
      costPrice:
        v.cost_price !== null && v.cost_price !== undefined
          ? Number(v.cost_price)
          : undefined,
      stock: v.stock !== null && v.stock !== undefined ? Number(v.stock) : 0,
      imageUrl:
        v.image_url ||
        v.imageUrl ||
        (Array.isArray(v.images) ? v.images[0] : '') ||
        '',
    };
  });

  const derivedColors =
    Array.isArray(p.colors) && p.colors.length > 0
      ? p.colors
      : Array.from(new Set(mappedVariants.map((v: any) => v.color).filter(Boolean)));
  const derivedSizes =
    Array.isArray(p.sizes) && p.sizes.length > 0
      ? p.sizes
      : Array.from(new Set(mappedVariants.map((v: any) => v.size).filter(Boolean)));

  const reviews = Array.isArray(p.product_reviews) ? p.product_reviews : [];
  const rawAnalytics = Array.isArray(p.product_analytics)
    ? p.product_analytics[0]
    : p.product_analytics;

  return {
    id: isNaN(Number(p.id)) ? p.id : Number(p.id),
    dbId: p.id,
    name: p.name || '',
    price: Number(p.price || 0),
    salePrice: p.sale_price ? Number(p.sale_price) : undefined,
    saleStartDate: p.sale_start_date,
    saleEndDate: p.sale_end_date,
    description: p.description || '',
    shortDescription: p.short_description || '',
    category: p.category || '',
    groupCategory: p.group_category || '',
    subcategories: p.subcategories || [],
    stock: p.stock !== null && p.stock !== undefined ? Number(p.stock) : 0,
    tags: p.tags || [],
    features: p.features || [],
    labels: p.labels || [],
    colors: derivedColors,
    sizes: derivedSizes,
    grades: p.grades || [],
    sku: p.sku || '',
    capacity: p.capacity || '',
    power: p.power || '',
    weight: p.weight !== null && p.weight !== undefined ? Number(p.weight) : undefined,
    weightUnit: p.weight_unit || 'kg',
    attributes: p.attributes || {},
    discount: p.discount ? Number(p.discount) : 0,
    brand: p.brand || '',
    countryOfOrigin: p.country_of_origin || '',
    supplierName: p.supplier_name || '',
    costPrice:
      p.cost_price !== null && p.cost_price !== undefined ? Number(p.cost_price) : undefined,
    currency: p.currency || 'KES',

    image_url: primaryImage,
    imageUrls,
    imageAltTexts: p.image_alt_texts || {},
    additional_images: additionalImages,
    adminId: p.merchant_id || 'admin',
    merchant_id: p.merchant_id || 'admin',
    merchantName,
    merchantStatus,
    merchantInfo,
    allowMultiplePurchases: p.allow_multiple_purchases !== false,
    hasVariants: p.has_variants || false,
    variants: mappedVariants,
    reviews,
    reviewStats: {
      totalReviews: reviews.length,
      averageRating:
        reviews.length > 0
          ? reviews.reduce((acc: number, r: any) => acc + (Number(r.rating) || 0), 0) /
            reviews.length
          : 0,
    },
    analytics: rawAnalytics
      ? {
          views: Number(rawAnalytics.views || 0),
          cartAdditions: Number(rawAnalytics.cart_additions || 0),
          wishlistAdditions: Number(rawAnalytics.wishlist_additions || 0),
          purchases: Number(rawAnalytics.purchases || 0),
          popularityScore: Number(rawAnalytics.popularity_score || 0),
        }
      : {
          views: 0,
          cartAdditions: 0,
          wishlistAdditions: 0,
          purchases: 0,
          popularityScore: 0,
        },

    trackInventory: p.track_inventory !== false,
    lowStockAlert: p.low_stock_alert || false,
    allowBackorders: p.allow_backorders || false,
    videoUrl: p.video_url || '',
    media: Array.isArray(p.media) ? p.media : [],
    status: p.status || 'active',
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  } as Product;
};

/**
 * Removes wholesale / internal sourcing data before exposing products to public storefronts.
 */
export function stripConfidentialProductFields(product: Product): Product {
  const { costPrice: _cp, supplierName: _sup, ...rest } = product;
  const variants = Array.isArray(product.variants)
    ? product.variants.map((v) => {
        const { costPrice: _vcp, ...vRest } = v;
        return vRest;
      })
    : [];
  return {
    ...rest,
    variants,
  } as Product;
}

/**
 * Queries a single product by ID directly from Supabase.
 * Throws if Supabase returns an error.
 */
export async function queryProductById(id: string | number): Promise<Product | null> {
  const normalizedId = String(id ?? '').trim();
  if (!normalizedId) return null;

  const supabase = getServiceSupabase();
  const { data: product, error } = await supabase
    .from('products')
    .select(
      `
      *,
      product_variants (*),
      product_reviews (*),
      users:merchant_id (uid, first_name, last_name, store_name, merchant_status, business_type)
    `
    )
    .eq('id', normalizedId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!product) {
    return null;
  }

  return mapDbProductToProduct(product, product.product_variants || [], product.users);
}

const getCachedProduct = cache(async (normalizedId: string): Promise<Product | null> => {
  try {
    return await queryProductById(normalizedId);
  } catch (error) {
    console.error(`[getServerProduct] Error loading product "${normalizedId}":`, error);
    return null;
  }
});

/**
 * Request-memoized product lookup for Server Components and Metadata generation.
 */
export async function getServerProduct(id: string | number): Promise<Product | null> {
  const normalizedId = String(id ?? '').trim();
  if (!normalizedId) return null;
  const prod = await getCachedProduct(normalizedId);
  return prod ? stripConfidentialProductFields(prod) : null;
}

/**
 * Queries products directly from Supabase with filtering.
 * Throws if Supabase returns an error.
 */
export async function queryProducts(filters: ServerProductFilters = {}): Promise<Product[]> {
  const supabase = getServiceSupabase();

  let query = supabase.from('products').select(`
    *,
    product_variants (*),
    product_analytics (*),
    product_reviews (rating),
    users:merchant_id (uid, first_name, last_name, store_name, merchant_status, business_type)
  `);

  if (filters.category) {
    query = query.eq('category', filters.category);
  }
  if (filters.supplier) {
    query = query.eq('supplier_name', filters.supplier);
  }
  if (filters.adminId) {
    query = query.eq('merchant_id', filters.adminId);
  }

  if (
    filters.maxPrice !== undefined &&
    filters.maxPrice !== null &&
    !isNaN(filters.maxPrice)
  ) {
    query = query.lte('price', filters.maxPrice);
  }

  if (
    filters.limit &&
    filters.limit > 0 &&
    !filters.keyword &&
    !filters.newArrivals &&
    Boolean(filters.includeUnapproved)
  ) {
    query = query.limit(filters.limit);
  }

  query = query.order('created_at', { ascending: false });

  const { data: dbProducts, error } = await query;

  if (error) {
    throw error;
  }

  let products: Product[] = (dbProducts || []).map((p: any) =>
    mapDbProductToProduct(p, p.product_variants || [], p.users)
  );

  // Filter unapproved merchants & archived products unless explicitly requested by privileged callers
  if (!filters.includeUnapproved) {
    products = products.filter(
      (p) =>
        (p as any).status !== 'archived' &&
        (p.adminId === 'admin' ||
          p.merchantStatus === 'approved' ||
          p.merchantStatus === 'verified' ||
          !p.merchantStatus)
    );
  }

  // Keyword filtering
  if (filters.keyword) {
    const searchTerms = filters.keyword.toLowerCase().split(/\s+/).filter(Boolean);
    products = products.filter((p) => {
      const searchableText = [
        p.name,
        p.description,
        p.category || '',
        p.brand || '',
        ...(p.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return searchTerms.every((term) => searchableText.includes(term));
    });
  }

  // New arrivals filter (within past 14 days)
  if (filters.newArrivals) {
    const twoWeeksAgo = new Date();
    twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
    products = products.filter((p) => {
      if (!p.createdAt) return false;
      return new Date(p.createdAt).getTime() >= twoWeeksAgo.getTime();
    });
  }

  if (filters.limit && filters.limit > 0) {
    products = products.slice(0, filters.limit);
  }

  return products;
}

/**
 * Resilient product list loader for Server Components (strips confidential wholesale fields).
 */
export async function getServerProducts(filters: ServerProductFilters = {}): Promise<Product[]> {
  try {
    const products = await queryProducts(filters);
    return products.map(stripConfidentialProductFields);
  } catch (error) {
    console.error('[getServerProducts] Error loading products:', error);
    return [];
  }
}
