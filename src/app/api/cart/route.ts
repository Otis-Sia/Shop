import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { verifyRequestAuth } from '@/lib/server/auth';
import { canAddToCartRole } from '@/lib/access';

export const dynamic = 'force-dynamic';

const MAX_CART_QUANTITY = 999;

const getAuthenticatedUid = async (request: Request): Promise<string | null> => {
  const auth = await verifyRequestAuth(request);
  return auth?.uid || null;
};

export async function GET(request: Request) {
  try {
    const uid = await getAuthenticatedUid(request);
    if (!uid) {
      return NextResponse.json({ CartItems: [] });
    }

    const supabase = getServiceSupabase();
    const { data: cartRows, error } = await supabase
      .from('user_cart_items')
      .select(`
        id,
        user_id,
        product_id,
        quantity,
        selected_color,
        selected_size,
        selected_variant_index,
        added_at,
        products:product_id (
          id,
          name,
          sku,
          price,
          sale_price,
          sale_start_date,
          sale_end_date,
          description,
          category,
          stock,
          track_inventory,
          allow_backorders,
          image_urls,
          tags,
          features,
          labels,
          colors,
          sizes,
          discount,
          brand,
          merchant_id,
          allow_multiple_purchases,
          has_variants,
          product_variants (
            id,
            product_id,
            name,
            sku,
            size,
            color,
            price,
            compare_at_price,
            stock,
            image_url,
            images,
            attributes
          )
        )
      `)
      .eq('user_id', uid)
      .order('added_at', { ascending: false });

    if (error) {
      console.error('Error fetching cart from Supabase:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const items = (cartRows || [])
      .map((row: any) => {
        const product = row.products;
        if (!product) {
          return null;
        }
        const imageUrls = Array.isArray(product.image_urls) ? product.image_urls : [];
        const mappedVariants = (Array.isArray(product.product_variants) ? product.product_variants : []).map(
          (v: any, idx: number) => ({
            id: v.id,
            productId: v.product_id,
            name: v.name || [v.color, v.size].filter(Boolean).join(' / ') || `Variant ${idx + 1}`,
            sku: v.sku || '',
            size: v.size || '',
            color: v.color || '',
            attributes: v.attributes || [],
            price: Number(v.price || 0),
            compareAtPrice:
              v.compare_at_price !== null && v.compare_at_price !== undefined
                ? Number(v.compare_at_price)
                : undefined,
            stock: v.stock !== null && v.stock !== undefined ? Number(v.stock) : 0,
            imageUrl: v.image_url || (Array.isArray(v.images) ? v.images[0] : '') || '',
          })
        );

        const formattedProduct = {
          id: isNaN(Number(product.id)) ? product.id : Number(product.id),
          name: product.name,
          sku: product.sku || '',
          price: Number(product.price || 0),
          salePrice: product.sale_price ? Number(product.sale_price) : undefined,
          saleStartDate: product.sale_start_date,
          saleEndDate: product.sale_end_date,
          description: product.description,
          category: product.category,
          stock: product.stock !== null ? Number(product.stock) : 0,
          trackInventory: product.track_inventory !== false,
          allowBackorders: Boolean(product.allow_backorders),
          image_url: imageUrls.length > 0 ? imageUrls[0] : '',
          imageUrls,
          tags: product.tags || [],
          features: product.features || [],
          colors: product.colors || [],
          sizes: product.sizes || [],
          discount: product.discount ? Number(product.discount) : 0,
          brand: product.brand || '',
          adminId: product.merchant_id || 'admin',
          allowMultiplePurchases: product.allow_multiple_purchases !== false,
          hasVariants: product.has_variants || mappedVariants.length > 0,
          variants: mappedVariants,
        };

        return {
          id: row.id,
          product_id: row.product_id,
          quantity: row.quantity,
          selectedColor: row.selected_color || undefined,
          selectedSize: row.selected_size || undefined,
          selectedVariantIndex: row.selected_variant_index !== null ? row.selected_variant_index : undefined,
          Product: formattedProduct,
        };
      })
      .filter(Boolean);

    return NextResponse.json({ CartItems: items });
  } catch (error: any) {
    console.error('Error in GET /api/cart:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch cart' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const uid = await getAuthenticatedUid(request);
    if (!uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getServiceSupabase();
    const { data: userProfile } = await supabase
      .from('users')
      .select('role')
      .eq('uid', uid)
      .maybeSingle();

    if (!canAddToCartRole(userProfile?.role)) {
      return NextResponse.json(
        { error: 'Admins and merchants cannot add products to cart.' },
        { status: 403 }
      );
    }

    const body = await request.json();

    // Check if body is batch sync
    if (body.syncItems && Array.isArray(body.syncItems)) {
      for (const item of body.syncItems) {
        if (!item || !item.product_id) continue;
        const itemQty = Math.min(MAX_CART_QUANTITY, Math.max(1, Math.floor(Number(item.quantity) || 1)));
        const colorPart = item.selectedColor ? `_${String(item.selectedColor).replace(/[^a-zA-Z0-9]/g, '')}` : '';
        const sizePart = item.selectedSize ? `_${String(item.selectedSize).replace(/[^a-zA-Z0-9]/g, '')}` : '';
        const variantPart =
          item.selectedVariantIndex !== undefined && item.selectedVariantIndex !== null
            ? `_v${item.selectedVariantIndex}`
            : '';
        const cartItemId = `${uid}_${item.product_id}${colorPart}${sizePart}${variantPart}`;

        const { data: existing } = await supabase
          .from('user_cart_items')
          .select('id, quantity')
          .eq('id', cartItemId)
          .maybeSingle();

        if (existing) {
          const { error: updErr } = await supabase
            .from('user_cart_items')
            .update({
              quantity: Math.min(MAX_CART_QUANTITY, existing.quantity + itemQty),
            })
            .eq('id', cartItemId);
          if (updErr) console.error('Cart sync update warning:', updErr);
        } else {
          const { error: insErr } = await supabase.from('user_cart_items').insert({
            id: cartItemId,
            user_id: uid,
            product_id: String(item.product_id),
            quantity: itemQty,
            selected_color: item.selectedColor || null,
            selected_size: item.selectedSize || null,
            selected_variant_index:
              item.selectedVariantIndex !== undefined && item.selectedVariantIndex !== null
                ? Number(item.selectedVariantIndex)
                : null,
            added_at: new Date().toISOString(),
          });
          if (insErr) console.error('Cart sync insert warning:', insErr);
        }
      }
      return NextResponse.json({ success: true, message: 'Cart synced successfully' });
    }

    const { productId, quantity = 1, selectedColor, selectedSize, selectedVariantIndex } = body;
    if (!productId) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > MAX_CART_QUANTITY) {
      return NextResponse.json(
        { error: `Quantity must be an integer between 1 and ${MAX_CART_QUANTITY}` },
        { status: 400 }
      );
    }

    const colorPart = selectedColor ? `_${String(selectedColor).replace(/[^a-zA-Z0-9]/g, '')}` : '';
    const sizePart = selectedSize ? `_${String(selectedSize).replace(/[^a-zA-Z0-9]/g, '')}` : '';
    const variantPart =
      selectedVariantIndex !== undefined && selectedVariantIndex !== null
        ? `_v${selectedVariantIndex}`
        : '';
    const cartItemId = `${uid}_${productId}${colorPart}${sizePart}${variantPart}`;

    const { data: existing } = await supabase
      .from('user_cart_items')
      .select('id, quantity')
      .eq('id', cartItemId)
      .maybeSingle();

    if (existing) {
      const { error } = await supabase
        .from('user_cart_items')
        .update({
          quantity: Math.min(MAX_CART_QUANTITY, existing.quantity + parsedQty),
        })
        .eq('id', cartItemId);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('user_cart_items').insert({
        id: cartItemId,
        user_id: uid,
        product_id: String(productId),
        quantity: parsedQty,
        selected_color: selectedColor || null,
        selected_size: selectedSize || null,
        selected_variant_index:
          selectedVariantIndex !== undefined && selectedVariantIndex !== null
            ? Number(selectedVariantIndex)
            : null,
        added_at: new Date().toISOString(),
      });
      if (error) throw error;
    }

    return NextResponse.json({ success: true, message: 'Item added to cart' });
  } catch (error: any) {
    console.error('Error in POST /api/cart:', error);
    return NextResponse.json({ error: error.message || 'Failed to add item to cart' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const uid = await getAuthenticatedUid(request);
    if (!uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id, quantity } = await request.json();
    if (!id || quantity === undefined) {
      return NextResponse.json({ error: 'Cart item ID and quantity are required' }, { status: 400 });
    }

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty > MAX_CART_QUANTITY) {
      return NextResponse.json(
        { error: `Quantity must be a valid integer up to ${MAX_CART_QUANTITY}` },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();
    if (parsedQty <= 0) {
      await supabase.from('user_cart_items').delete().eq('id', id).eq('user_id', uid);
    } else {
      const { error } = await supabase
        .from('user_cart_items')
        .update({ quantity: parsedQty })
        .eq('id', id)
        .eq('user_id', uid);
      if (error) throw error;
    }

    return NextResponse.json({ success: true, message: 'Cart item updated' });
  } catch (error: any) {
    console.error('Error in PUT /api/cart:', error);
    return NextResponse.json({ error: error.message || 'Failed to update cart item' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const uid = await getAuthenticatedUid(request);
    if (!uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const clearAll = searchParams.get('clear') === 'true';

    const supabase = getServiceSupabase();

    if (clearAll) {
      const { error } = await supabase
        .from('user_cart_items')
        .delete()
        .eq('user_id', uid);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Cart cleared' });
    }

    if (!id) {
      return NextResponse.json({ error: 'Item ID is required' }, { status: 400 });
    }

    const { error } = await supabase
      .from('user_cart_items')
      .delete()
      .eq('id', id)
      .eq('user_id', uid);

    if (error) throw error;

    return NextResponse.json({ success: true, message: 'Cart item removed' });
  } catch (error: any) {
    console.error('Error in DELETE /api/cart:', error);
    return NextResponse.json({ error: error.message || 'Failed to remove cart item' }, { status: 500 });
  }
}
