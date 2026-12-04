import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';
import { syncSingleProduct } from '@/lib/api/meta';
import { sanitizeCatalogImageUrls } from '@/lib/images/catalog-images';
import { mapDbProductToProduct, queryProducts, stripConfidentialProductFields } from '@/lib/server/products';
import { verifyRequestAuth } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const keyword = searchParams.get('keyword') || undefined;
    const category = searchParams.get('category') || undefined;
    const supplier = searchParams.get('supplier') || undefined;
    const maxPriceParam = searchParams.get('maxPrice');
    const maxPrice = maxPriceParam ? Number(maxPriceParam) : undefined;
    const adminId = searchParams.get('adminId') || undefined;

    const newArrivals = searchParams.get('newArrivals') === 'true';
    const requestedIncludeUnapproved = searchParams.get('includeUnapproved') === 'true';
    const limitParam = searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;

    // Check whether requester is an authenticated admin/merchant
    let isPrivileged = false;
    const auth = await verifyRequestAuth(request);
    if (auth) {
      const supabase = getServiceSupabase();
      const { data: profile } = await supabase
        .from('users')
        .select('role, merchant_status')
        .eq('uid', auth.uid)
        .maybeSingle();
      isPrivileged =
        profile?.role === 'admin' ||
        profile?.role === 'merchant' ||
        profile?.merchant_status === 'approved' ||
        profile?.merchant_status === 'verified';
    }

    const rawProducts = await queryProducts({
      keyword,
      category,
      supplier: isPrivileged ? supplier : undefined,
      maxPrice,
      adminId,
      newArrivals,
      includeUnapproved: isPrivileged && requestedIncludeUnapproved,
      limit,
    });

    const products = isPrivileged
      ? rawProducts
      : rawProducts.map(stripConfidentialProductFields);

    return NextResponse.json(
      { products },
      {
        headers: {
          'Cache-Control': isPrivileged
            ? 'private, no-store'
            : 'public, s-maxage=60, stale-while-revalidate=300',
        },
      }
    );
  } catch (error: any) {
    console.error('Error in GET /api/products:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch products' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized: Missing token' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    let decoded;
    try {
      decoded = await verifyIdToken(token);
    } catch (err) {
      return NextResponse.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
    }

    const uid = decoded.sub;
    const body = await request.json();

    const supabase = getServiceSupabase();

    // Verify user role
    const { data: userProfile } = await supabase
      .from('users')
      .select('role, merchant_status')
      .eq('uid', uid)
      .maybeSingle();

    const isMerchantOrAdmin = userProfile?.role === 'merchant' || userProfile?.role === 'admin' || userProfile?.merchant_status === 'approved' || userProfile?.merchant_status === 'verified';
    if (!isMerchantOrAdmin) {
      return NextResponse.json({ error: 'Forbidden: Only merchants or admins can create products' }, { status: 403 });
    }

    // Validation for mandatory fields
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'Product name is required' }, { status: 400 });
    }

    const price = Number(body.price);
    if (body.price === undefined || body.price === null || isNaN(price) || price <= 0) {
      return NextResponse.json({ error: 'A valid product price (> 0) is required' }, { status: 400 });
    }

    const costPrice = Number(body.costPrice !== undefined ? body.costPrice : body.cost_price);
    if (body.costPrice === undefined && body.cost_price === undefined || isNaN(costPrice) || costPrice <= 0) {
      return NextResponse.json({ error: 'A valid cost price (> 0) is required' }, { status: 400 });
    }

    if (price <= costPrice) {
      return NextResponse.json({ error: 'Product regular price must be strictly greater than cost price' }, { status: 400 });
    }

    const supplierName = typeof (body.supplierName || body.supplier_name) === 'string' ? (body.supplierName || body.supplier_name).trim() : '';
    if (!supplierName) {
      return NextResponse.json({ error: 'Supplier name is required' }, { status: 400 });
    }

    const rawSalePrice = body.salePrice ?? body.sale_price;
    if (rawSalePrice !== undefined && rawSalePrice !== null && rawSalePrice !== '') {
      const salePrice = Number(rawSalePrice);
      if (isNaN(salePrice) || salePrice <= 0) {
        return NextResponse.json({ error: 'Sale price must be greater than 0 if provided' }, { status: 400 });
      }
      if (salePrice >= price) {
        return NextResponse.json({ error: 'Sale price must be lower than regular price' }, { status: 400 });
      }
      if (salePrice < costPrice) {
        return NextResponse.json({ error: 'Sale price cannot be lower than cost price' }, { status: 400 });
      }
    }

    const category = typeof body.category === 'string' ? body.category.trim() : '';
    if (!category) {
      return NextResponse.json({ error: 'Product category is required' }, { status: 400 });
    }

    const rawImages = body.imageUrls || (body.image_url ? [body.image_url] : []);
    const validImages = Array.isArray(rawImages) ? rawImages.filter((u: any) => typeof u === 'string' && u.trim() !== '') : [];
    if (validImages.length === 0) {
      return NextResponse.json({ error: 'At least one product image is required' }, { status: 400 });
    }

    

    if (body.trackInventory !== false) {
      const stock = Number(body.stock);
      if (body.stock === undefined || body.stock === null || isNaN(stock) || stock < 0) {
        return NextResponse.json({ error: 'Stock quantity is required when inventory tracking is enabled' }, { status: 400 });
      }
    }

    if (body.hasVariants) {
      if (!Array.isArray(body.variants) || body.variants.length === 0) {
        return NextResponse.json({ error: 'At least one variant must be configured when variants are enabled' }, { status: 400 });
      }
      for (let i = 0; i < body.variants.length; i++) {
        const v = body.variants[i];
        const vPrice = Number(v.price);
        const vStock = Number(v.stock);
        if (isNaN(vPrice) || vPrice < 0) {
          return NextResponse.json({ error: `Variant #${i + 1} must have a valid price` }, { status: 400 });
        }
        if (body.trackInventory !== false && (isNaN(vStock) || vStock < 0)) {
          return NextResponse.json({ error: `Variant #${i + 1} must have a valid stock quantity` }, { status: 400 });
        }
      }
    }

    const productId = body.id ? body.id.toString() : Date.now().toString();

    // Check if existing product exists to preserve merchant_id or verify ownership
    const { data: existingProd } = await supabase
      .from('products')
      .select('merchant_id')
      .eq('id', productId)
      .maybeSingle();

    if (existingProd && existingProd.merchant_id !== uid && userProfile?.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden: You do not own this product' }, { status: 403 });
    }

    const merchantIdToUse = existingProd ? existingProd.merchant_id : uid;

    const normalizedSku = typeof body.sku === 'string' && body.sku.trim() ? body.sku.trim() : null;
    const resolvedCostPrice = body.costPrice !== undefined ? body.costPrice : body.cost_price;
    const resolvedStock = body.stock !== undefined && body.stock !== null && body.stock !== '' ? Number(body.stock) : 0;

    const productPayload = {
      id: productId,
      merchant_id: merchantIdToUse,

      name: body.name || '',
      short_description: typeof body.shortDescription === 'string' ? body.shortDescription.slice(0, 500) : '',
      description: body.description || '',
      sku: normalizedSku,
      supplier_name: body.supplierName || body.supplier_name || '',
      cost_price: resolvedCostPrice !== undefined && resolvedCostPrice !== null && resolvedCostPrice !== '' ? Number(resolvedCostPrice) : null,
      price: Number(body.price || 0),
      sale_price: body.salePrice ? Number(body.salePrice) : null,
      sale_start_date: body.saleStartDate || null,
      sale_end_date: body.saleEndDate || null,
      discount: body.discount ? Number(body.discount) : null,
      brand: body.brand || '',
      country_of_origin: body.countryOfOrigin || '',
      currency: body.currency || 'KES',
      track_inventory: body.trackInventory !== false,
      stock: resolvedStock,
      stock_quantity: resolvedStock,
      low_stock_alert: body.lowStockAlert || false,
      allow_backorders: body.allowBackorders || false,
      group_category: body.groupCategory || '',
      category: body.category || '',
      subcategories: body.subcategories || [],
      image_urls: sanitizeCatalogImageUrls(body.imageUrls || (body.image_url ? [body.image_url] : [])),
      image_alt_texts: body.imageAltTexts || {},
      allow_multiple_purchases: body.allowMultiplePurchases !== false,
      video_url: body.videoUrl || '',
      tags: body.tags || [],
      features: body.features || [],
      labels: body.labels || [],
      colors: body.colors || [],
      sizes: body.sizes || [],
      grades: body.grades || [],
      capacity: body.capacity || '',
      power: body.power || '',
      weight: body.weight !== undefined && body.weight !== null && body.weight !== '' ? Number(body.weight) : null,
      weight_unit: body.weightUnit || body.weight_unit || 'kg',
      attributes: typeof body.attributes === 'object' && body.attributes !== null ? body.attributes : {},
      has_variants: body.hasVariants || (body.variants && body.variants.length > 0) || false,
      
      created_at: existingProd ? undefined : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { data: insertedProduct, error: prodError } = await supabase
      .from('products')
      .upsert(productPayload)
      .select()
      .single();

    if (prodError) {
      console.error('Error inserting product:', prodError);
      return NextResponse.json({ error: prodError.message }, { status: 500 });
    }

    // Always clear old variants first to ensure accurate state
    await supabase.from('product_variants').delete().eq('product_id', productId);

    // Insert new variants if present and hasVariants is enabled
    if (body.hasVariants && body.variants && Array.isArray(body.variants) && body.variants.length > 0) {
      const seenVariantSkus = new Set<string>();
      const variantRows = body.variants.map((v: any, index: number) => {
        const color = v.color || (Array.isArray(v.attributes) ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'color')?.value : '') || '';
        const size = v.size || (Array.isArray(v.attributes) ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'size')?.value : '') || '';
        const attrValues = Array.isArray(v.attributes) ? v.attributes.map((a: any) => a.value).filter(Boolean) : [];
        const fallbackName = attrValues.length > 0 ? attrValues.join(' / ') : [color, size].filter(Boolean).join(' / ');
        const name = (v.name && !v.name.toLowerCase().startsWith('option ')) ? v.name : (fallbackName || `Variant ${index + 1}`);

        const baseCandidate = (v.sku && typeof v.sku === 'string' && v.sku.trim())
          ? v.sku.trim()
          : `${productPayload.sku || 'SKU'}-${index + 1}`;
        let uniqueSku = baseCandidate;
        let counter = 1;
        while (seenVariantSkus.has(uniqueSku.toUpperCase())) {
          counter++;
          uniqueSku = `${baseCandidate}-${counter}`;
        }
        seenVariantSkus.add(uniqueSku.toUpperCase());

        return {
          id: v.id || `${productId}_v${index}_${Date.now()}`,
          product_id: productId,
          name: name,
          sku: uniqueSku,
          size: size,
          color: color,
          attributes: v.attributes || [],
          price: Number(v.price || productPayload.price),
          stock: v.stock !== undefined && v.stock !== null && v.stock !== '' ? Number(v.stock) : productPayload.stock,
          image_url: v.imageUrl || v.image_url || '',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
      });

      const { error: variantError } = await supabase
        .from('product_variants')
        .insert(variantRows);

      if (variantError) {
        console.error('Error inserting variants:', variantError);
        return NextResponse.json(
          { error: `Product saved but failed to save variants: ${variantError.message}` },
          { status: 500 }
        );
      }
    }

    const finalProduct = mapDbProductToProduct(insertedProduct, (body.hasVariants && body.variants) ? body.variants : [], userProfile);

    // Delta sync: sync this single product to Meta Catalog in the background
    try {
      syncSingleProduct(finalProduct).catch((syncErr: any) => {
        console.warn("Background delta sync warning for product", productId, syncErr.message);
      });
    } catch (_) {}

    return NextResponse.json({ success: true, product: finalProduct });
  } catch (error: any) {
    console.error('Error in POST /api/products:', error);
    return NextResponse.json({ error: error.message || 'Failed to save product' }, { status: 500 });
  }
}
