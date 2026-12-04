import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { requireAuth } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const uid = authResult.auth.uid;
    const { id } = await params;
    const supabase = getServiceSupabase();

    let { data: order, error } = await supabase
      .from('orders')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!order && !error) {
      // Fallback: search by checkout_id (scoped to caller unless admin)
      const { data: checkoutOrder, error: chkError } = await supabase
        .from('orders')
        .select('*')
        .eq('checkout_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!chkError && checkoutOrder) {
        order = checkoutOrder;
      }
    }

    if (error) {
      console.error('Error fetching order from Supabase:', error);
      return NextResponse.json({ error: 'Failed to fetch order' }, { status: 500 });
    }

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Verify ownership or admin access
    const { data: profile } = await supabase
      .from('users')
      .select('role')
      .eq('uid', uid)
      .maybeSingle();

    const isAdmin = profile?.role === 'admin';
    const isMerchantOwner = order.merchant_id === uid;
    const isBuyer = order.user_id === uid;

    if (!isBuyer && !isMerchantOwner && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const rawItems = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items || []);
    const canSeeSupplier = isAdmin || isMerchantOwner;
    const safeItems = Array.isArray(rawItems)
      ? rawItems.map((item: any) => {
          if (canSeeSupplier) return item;
          const { supplierName: _sup, ...rest } = item || {};
          return rest;
        })
      : [];

    const formattedOrder = {
      id: order.id,
      userId: order.user_id,
      adminId: order.merchant_id,
      merchant_id: order.merchant_id,
      cartId: order.cart_id,
      checkoutId: order.checkout_id,
      status: order.status,
      totalAmount: Number(order.total_amount || 0),
      contactInformation: typeof order.contact_information === 'string' ? JSON.parse(order.contact_information) : order.contact_information,
      shippingAddress: typeof order.shipping_address === 'string' ? JSON.parse(order.shipping_address) : order.shipping_address,
      shippingInformation: typeof order.shipping_information === 'string' ? JSON.parse(order.shipping_information) : order.shipping_information,
      items: safeItems,
      paymentMethod: order.payment_method || 'mpesa',
      paymentStatus: order.payment_status || 'pending',
      mpesaReceiptNumber: order.mpesa_receipt_number || null,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
    };

    return NextResponse.json({ order: formattedOrder });
  } catch (error: any) {
    console.error('Error fetching single order:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch order' }, { status: 500 });
  }
}
