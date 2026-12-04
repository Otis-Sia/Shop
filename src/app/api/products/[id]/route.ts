import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';
import { syncSingleProduct, deleteProducts } from '@/lib/api/meta';
import { mapDbProductToProduct, queryProductById, stripConfidentialProductFields } from '@/lib/server/products';
import { verifyRequestAuth } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const formattedProduct = await queryProductById(id);

    if (!formattedProduct) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    let isPrivileged = false;
    const auth = await verifyRequestAuth(request);
    if (auth) {
      const supabase = getServiceSupabase();
      const { data: profile } = await supabase
        .from('users')
        .select('role')
        .eq('uid', auth.uid)
        .maybeSingle();
      isPrivileged = profile?.role === 'admin' || formattedProduct.merchant_id === auth.uid;
    }

    return NextResponse.json({
      product: isPrivileged ? formattedProduct : stripConfidentialProductFields(formattedProduct),
    });
  } catch (error: any) {
    console.error('Error fetching single product:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch product' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    let decoded;
    try {
      decoded = await verifyIdToken(token);
    } catch (err) {
      return NextResponse.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
    }

    const uid = decoded.sub;
    const supabase = getServiceSupabase();

    // Verify ownership or admin role
    const { data: userProfile } = await supabase
      .from('users')
      .select('role')
      .eq('uid', uid)
      .maybeSingle();

    const { data: product } = await supabase
      .from('products')
      .select('merchant_id')
      .eq('id', id)
      .maybeSingle();

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    if (product.merchant_id !== uid && userProfile?.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden: You do not own this product' }, { status: 403 });
    }

    // Delete variants & reviews first
    await supabase.from('product_variants').delete().eq('product_id', id);
    await supabase.from('product_reviews').delete().eq('product_id', id);
    const { error: delError } = await supabase.from('products').delete().eq('id', id);

    if (delError) {
      throw delError;
    }

    // Delta sync: delete product from Meta Catalog in the background
    try {
      deleteProducts([String(id)]).catch((metaErr: any) => {
        console.warn("Background Meta delete warning for product", id, metaErr.message);
      });
    } catch (_) {}

    return NextResponse.json({ success: true, message: 'Product deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting product:', error);
    return NextResponse.json({ error: error.message || 'Failed to delete product' }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    let decoded;
    try {
      decoded = await verifyIdToken(token);
    } catch (err) {
      return NextResponse.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
    }

    const uid = decoded.sub;
    const supabase = getServiceSupabase();

    // Verify ownership or admin role
    const { data: userProfile } = await supabase
      .from('users')
      .select('role')
      .eq('uid', uid)
      .maybeSingle();

    const { data: product } = await supabase
      .from('products')
      .select('merchant_id, price, cost_price')
      .eq('id', id)
      .maybeSingle();

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    if (product.merchant_id !== uid && userProfile?.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden: You do not own this product' }, { status: 403 });
    }

    const body = await request.json();
    const allowedUpdates: Record<string, any> = {
      updated_at: new Date().toISOString()
    };

    if (body.supplierName !== undefined || body.supplier_name !== undefined) {
      const sup = (body.supplierName ?? body.supplier_name ?? '').trim();
      if (!sup) {
        return NextResponse.json({ error: 'Supplier name cannot be empty' }, { status: 400 });
      }
      allowedUpdates.supplier_name = sup;
    }
    if (body.sku !== undefined) {
      allowedUpdates.sku = typeof body.sku === 'string' && body.sku.trim() ? body.sku.trim() : null;
    }
    if (body.costPrice !== undefined || body.cost_price !== undefined) {
      const cp = body.costPrice !== undefined ? (body.costPrice === '' ? null : Number(body.costPrice)) : (body.cost_price === '' ? null : Number(body.cost_price));
      if (cp !== null && (isNaN(cp) || cp <= 0)) {
        return NextResponse.json({ error: 'Cost price must be greater than 0' }, { status: 400 });
      }
      allowedUpdates.cost_price = cp;
    }
    if (body.price !== undefined) {
      const p = Number(body.price);
      if (isNaN(p) || p <= 0) {
        return NextResponse.json({ error: 'Regular price must be greater than 0' }, { status: 400 });
      }
      allowedUpdates.price = p;
    }

    // Relational check: price must be > cost_price
    const finalPrice = allowedUpdates.price !== undefined ? allowedUpdates.price : Number(product.price);
    const finalCost = allowedUpdates.cost_price !== undefined ? allowedUpdates.cost_price : (product.cost_price ? Number(product.cost_price) : null);
    if (finalPrice !== undefined && finalCost !== null && finalPrice <= finalCost) {
      return NextResponse.json({ error: `Regular price (${finalPrice}) must be strictly greater than cost price (${finalCost})` }, { status: 400 });
    }

    if (body.salePrice !== undefined || body.sale_price !== undefined) {
      const sp = body.salePrice ?? body.sale_price;
      const parsedSp = sp === '' || sp === null ? null : Number(sp);
      if (parsedSp !== null) {
        if (isNaN(parsedSp) || parsedSp <= 0) {
          return NextResponse.json({ error: 'Sale price must be greater than 0' }, { status: 400 });
        }
        if (finalPrice && parsedSp >= finalPrice) {
          return NextResponse.json({ error: `Sale price (${parsedSp}) must be lower than regular price (${finalPrice})` }, { status: 400 });
        }
        if (finalCost && parsedSp < finalCost) {
          return NextResponse.json({ error: `Sale price (${parsedSp}) cannot be lower than cost price (${finalCost})` }, { status: 400 });
        }
      }
      allowedUpdates.sale_price = parsedSp;
    }
    if (body.stock !== undefined) {
      const parsedStock = body.stock === '' || body.stock === null ? null : Number(body.stock);
      if (parsedStock !== null && (!Number.isFinite(parsedStock) || parsedStock < 0)) {
        return NextResponse.json({ error: 'Stock must be a non-negative number' }, { status: 400 });
      }
      allowedUpdates.stock = parsedStock;
      allowedUpdates.stock_quantity = parsedStock ?? 0;
    }

    const { data: updatedProduct, error: updateError } = await supabase
      .from('products')
      .update(allowedUpdates)
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      throw updateError;
    }

    // Delta sync: pass mapped camelCase product to Meta Catalog
    try {
      const mappedForSync = mapDbProductToProduct(updatedProduct);
      syncSingleProduct(mappedForSync).catch((syncErr: any) => {
        console.warn("Background delta sync warning for product", id, syncErr.message);
      });
    } catch {
      // Non-blocking sync
    }

    return NextResponse.json({ success: true, product: updatedProduct });
  } catch (error: any) {
    console.error('Error patching product:', error);
    return NextResponse.json({ error: error.message || 'Failed to update product' }, { status: 500 });
  }
}
