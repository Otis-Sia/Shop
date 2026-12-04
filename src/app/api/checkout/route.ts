import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';
import { canAddToCartRole } from '@/lib/access';
import { resolveEffectiveUnitPrice } from '@/lib/pricing/resolve-price';
import { calculatePopularityScore } from '@/lib/analytics/popularity';

export const dynamic = 'force-dynamic';

const MAX_ITEM_QUANTITY = 999;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { items, contactInformation, shippingAddress, shippingInformation } = body;

    // Server-Side Session Validation
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const token = authHeader.split('Bearer ')[1];

    let decodedToken;
    try {
      decodedToken = await verifyIdToken(token);
    } catch (authError) {
      console.error('Invalid token:', authError);
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const secureUserId = decodedToken.sub;
    if (!secureUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Missing required checkout information' }, { status: 400 });
    }

    const supabase = getServiceSupabase();

    // Enforce customer-only purchasing policy server-side
    const { data: userProfile } = await supabase
      .from('users')
      .select('role')
      .eq('uid', secureUserId)
      .maybeSingle();

    if (!canAddToCartRole(userProfile?.role)) {
      return NextResponse.json(
        { error: 'Admins and merchants cannot purchase items.' },
        { status: 403 }
      );
    }

    let calculatedTotal = 0;
    const itemsByMerchant: Record<string, any[]> = {};
    const requestedProductQty = new Map<string, { name: string; available: number; totalQty: number }>();
    const requestedVariantQty = new Map<string, { name: string; available: number; totalQty: number }>();

    // 1. Fetch all requested products and authoritatively verify prices, quantities & stock
    for (const item of items) {
      if (!item || !item.productId) {
        return NextResponse.json({ error: 'Invalid item: productId is required' }, { status: 400 });
      }

      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
        return NextResponse.json(
          { error: `Invalid quantity for product ${item.productId}. Must be an integer between 1 and ${MAX_ITEM_QUANTITY}.` },
          { status: 400 }
        );
      }

      const { data: product, error } = await supabase
        .from('products')
        .select('*, product_variants(*)')
        .eq('id', item.productId.toString())
        .maybeSingle();

      if (error || !product) {
        return NextResponse.json({ error: `Product ${item.productId} not found.` }, { status: 404 });
      }

      if (product.status === 'archived' || product.status === 'out_of_stock') {
        return NextResponse.json(
          { error: `Product ${product.name || item.productId} is currently unavailable.` },
          { status: 409 }
        );
      }

      const name = product.name || 'Product';
      const merchantId = product.merchant_id || 'admin';

      // Match authoritative variant from DB
      let matchingVariant: any = null;
      const variants = Array.isArray(product.product_variants) ? product.product_variants : [];
      const selectedColor = item.selectedColor || item.color || null;
      const selectedSize = item.selectedSize || item.size || null;

      if (variants.length > 0) {
        if (
          item.selectedVariantIndex !== undefined &&
          item.selectedVariantIndex !== null &&
          Number.isInteger(Number(item.selectedVariantIndex)) &&
          variants[Number(item.selectedVariantIndex)]
        ) {
          matchingVariant = variants[Number(item.selectedVariantIndex)];
        } else if (selectedColor || selectedSize) {
          matchingVariant = variants.find((v: any) => {
            const matchSize = selectedSize ? v.size === selectedSize : true;
            const matchColor = selectedColor ? v.color === selectedColor : true;
            return matchSize && matchColor;
          });
        }
      }

      const variantSku = matchingVariant?.sku || null;
      const variantImageUrl =
        matchingVariant?.image_url ||
        (Array.isArray(matchingVariant?.images) ? matchingVariant.images[0] : null) ||
        null;
      const variantName = matchingVariant?.name || item.variantName || null;

      const priceInfo = resolveEffectiveUnitPrice({
        price: product.price,
        salePrice: product.sale_price,
        saleStartDate: product.sale_start_date,
        saleEndDate: product.sale_end_date,
        discount: product.discount,
        variantPrice: matchingVariant?.price,
      });

      if (priceInfo.unitPrice <= 0) {
        return NextResponse.json(
          { error: `Product ${name} does not have a valid price configured.` },
          { status: 400 }
        );
      }

      // Authoritative stock check (aggregating duplicate lines across the cart)
      const trackInventory = product.track_inventory !== false;
      const allowBackorders = Boolean(product.allow_backorders);

      if (trackInventory && !allowBackorders) {
        if (matchingVariant && matchingVariant.stock !== null && matchingVariant.stock !== undefined) {
          const vKey = String(matchingVariant.id);
          const vStock = Number(matchingVariant.stock);
          const prev = requestedVariantQty.get(vKey);
          const nextQty = (prev?.totalQty || 0) + quantity;
          if (vStock < nextQty) {
            return NextResponse.json(
              { error: `Insufficient stock for ${name} (${variantName || 'variant'}). Available: ${vStock}` },
              { status: 409 }
            );
          }
          requestedVariantQty.set(vKey, { name, available: vStock, totalQty: nextQty });
        } else if (product.stock !== null && product.stock !== undefined) {
          const pKey = String(product.id);
          const pStock = Number(product.stock);
          const prev = requestedProductQty.get(pKey);
          const nextQty = (prev?.totalQty || 0) + quantity;
          if (pStock < nextQty) {
            return NextResponse.json(
              { error: `Insufficient stock for product ${name}. Available: ${pStock}` },
              { status: 409 }
            );
          }
          requestedProductQty.set(pKey, { name, available: pStock, totalQty: nextQty });
        }
      }

      // Authoritatively resolve display & fulfillment metadata from DB (never client overrides)
      const imageUrls = Array.isArray(product.image_urls) ? product.image_urls : [];
      const fallbackImg = imageUrls.length > 0 ? imageUrls[0] : null;
      const resolvedImageUrl = variantImageUrl || fallbackImg;
      const resolvedSku = variantSku || product.sku || null;
      const resolvedSupplier = product.supplier_name || null;

      calculatedTotal = Number((calculatedTotal + priceInfo.unitPrice * quantity).toFixed(2));

      if (!itemsByMerchant[merchantId]) {
        itemsByMerchant[merchantId] = [];
      }

      itemsByMerchant[merchantId].push({
        productId: item.productId.toString(),
        variantId: matchingVariant?.id || null,
        quantity,
        price: priceInfo.unitPrice,
        name,
        variantName,
        selectedColor,
        selectedSize,
        color: selectedColor,
        size: selectedSize,
        selectedVariantIndex:
          item.selectedVariantIndex !== undefined && item.selectedVariantIndex !== null
            ? Number(item.selectedVariantIndex)
            : null,
        imageUrl: resolvedImageUrl,
        sku: resolvedSku,
        supplierName: resolvedSupplier,
      });
    }

    const timestamp = new Date().toISOString();

    // 2. Create Cart record in Supabase
    const cartId = `cart_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const { error: cartError } = await supabase.from('carts').insert({
      id: cartId,
      user_id: secureUserId,
      total_amount: calculatedTotal,
      created_at: timestamp,
      updated_at: timestamp,
    });
    if (cartError) {
      console.error('Error recording cart:', cartError);
    }

    // 3. Payment processing configuration
    const paymentMethod = body.paymentMethod === 'pesapal' ? 'pesapal' : 'mpesa';
    const checkoutId = `chk_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    let pesapalRedirectUrl: string | null = null;
    let pesapalTrackingId: string | null = null;

    if (
      process.env.ENABLE_PESAPAL === 'true' &&
      paymentMethod === 'pesapal' &&
      process.env.PESAPAL_CONSUMER_KEY &&
      process.env.PESAPAL_CONSUMER_SECRET
    ) {
      try {
        const { submitPesapalOrder, registerPesapalIPN } = await import('@/lib/api/pesapal');
        const baseUrl = (
          process.env.NEXT_PUBLIC_APP_URL ||
          process.env.NEXT_PUBLIC_SITE_URL ||
          'https://juj4.cepine.com'
        ).replace(/\/+$/, '');
        let ipnId = process.env.PESAPAL_IPN_ID;

        if (!ipnId) {
          try {
            ipnId = await registerPesapalIPN(`${baseUrl}/api/pesapal/ipn`);
          } catch (ipnErr) {
            console.warn('Could not auto-register Pesapal IPN:', ipnErr);
          }
        }

        const names = (contactInformation?.fullName || 'Customer').trim().split(' ');
        const firstName = names[0] || 'Customer';
        const lastName = names.slice(1).join(' ') || '';

        const pesapalRes = await submitPesapalOrder({
          id: checkoutId,
          currency: 'KES',
          amount: calculatedTotal,
          description: `Order checkout for ${items.length} item(s)`,
          callback_url: `${baseUrl}/order-confirmation?checkoutId=${encodeURIComponent(checkoutId)}`,
          notification_id: ipnId || '',
          billing_address: {
            email_address: contactInformation?.email || decodedToken.email || 'support@juj4.cepine.com',
            phone_number: contactInformation?.phone || '',
            first_name: firstName,
            last_name: lastName,
            line_1: shippingAddress?.street || '',
            city: shippingAddress?.city || 'Nairobi',
            country_code: 'KE',
          },
        });

        pesapalRedirectUrl = pesapalRes.redirect_url;
        pesapalTrackingId = pesapalRes.order_tracking_id;
      } catch (pesapalErr) {
        console.error('Pesapal order initiation error:', pesapalErr);
        if (paymentMethod === 'pesapal' && process.env.NODE_ENV === 'production') {
          return NextResponse.json(
            { error: 'Failed to initiate payment gateway with Pesapal' },
            { status: 502 }
          );
        }
      }
    }

    // 4. Create Checkout record in Supabase
    const { error: chkError } = await supabase.from('checkouts').insert({
      id: checkoutId,
      user_id: secureUserId,
      cart_id: cartError ? null : cartId,
      contact_information: contactInformation || {},
      shipping_address: shippingAddress || {},
      shipping_information: shippingInformation || { method: 'Standard Delivery', cost: 0 },
      status: 'pending',
      total_amount: calculatedTotal,
      payment_method: paymentMethod,
      payment_reference: checkoutId,
      pesapal_tracking_id: pesapalTrackingId,
      payment_status: 'pending',
      created_at: timestamp,
      updated_at: timestamp,
    });

    if (chkError) {
      console.error('Error recording checkout:', chkError);
      throw new Error(`Failed to initialize checkout: ${chkError.message}`);
    }

    // 5. Create Orders for each merchant
    let firstOrderId = '';
    const createdOrders: { id: string }[] = [];

    for (const mId in itemsByMerchant) {
      const mItems = itemsByMerchant[mId];
      const mTotal = Number(
        mItems.reduce((sum, i) => sum + i.price * i.quantity, 0).toFixed(2)
      );

      const orderId = `ord_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

      const { error: orderError } = await supabase.from('orders').insert({
        id: orderId,
        user_id: secureUserId,
        merchant_id: mId,
        cart_id: cartError ? null : cartId,
        checkout_id: checkoutId,
        status: 'pending',
        total_amount: mTotal,
        payment_method: paymentMethod,
        payment_reference: checkoutId,
        pesapal_tracking_id: pesapalTrackingId,
        payment_status: 'pending',
        contact_information: contactInformation || {},
        shipping_address: shippingAddress || {},
        shipping_information: shippingInformation || { method: 'Standard Delivery', cost: 0 },
        items: mItems,
        created_at: timestamp,
        updated_at: timestamp,
      });

      if (orderError) {
        console.error('Error creating order row:', orderError);
        throw orderError;
      }

      if (!firstOrderId) {
        firstOrderId = orderId;
      }
      createdOrders.push({ id: orderId });
    }

    // 6. Track analytics purchase intent using canonical popularity formula
    for (const item of items) {
      const pId = item.productId.toString();
      const pQty = Math.max(1, Number(item.quantity) || 1);
      try {
        const { error: rpcErr } = await supabase.rpc('track_product_event', {
          p_product_id: pId,
          p_event_type: 'purchase',
          p_quantity: pQty,
        });

        if (rpcErr) {
          const { data: existingRow } = await supabase
            .from('product_analytics')
            .select('*')
            .eq('product_id', pId)
            .maybeSingle();

          const newViews = Number(existingRow?.views || 0);
          const newCart = Number(existingRow?.cart_additions || 0);
          const newWishlist = Number(existingRow?.wishlist_additions || 0);
          const newPurchases = Number(existingRow?.purchases || 0) + pQty;
          const score = calculatePopularityScore({
            views: newViews,
            wishlistAdditions: newWishlist,
            cartAdditions: newCart,
            purchases: newPurchases,
          });
          const now = new Date().toISOString();

          if (existingRow) {
            await supabase
              .from('product_analytics')
              .update({
                purchases: newPurchases,
                popularity_score: score,
                updated_at: now,
              })
              .eq('product_id', pId);
          } else {
            await supabase
              .from('product_analytics')
              .insert({
                product_id: pId,
                views: 0,
                cart_additions: 0,
                wishlist_additions: 0,
                purchases: pQty,
                popularity_score: score,
                created_at: now,
                updated_at: now,
              });
          }
        }
      } catch (analyticsErr) {
        console.warn('Analytics purchase tracking warning:', analyticsErr);
      }
    }

    return NextResponse.json({
      success: true,
      checkoutId,
      totalAmount: calculatedTotal,
      firstOrderId,
      createdOrders,
      redirectUrl: pesapalRedirectUrl,
    });
  } catch (error: any) {
    console.error('Checkout error:', error);
    if (error.message && error.message.includes('Insufficient stock')) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({ error: error.message || 'Checkout failed' }, { status: 500 });
  }
}
