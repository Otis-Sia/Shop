import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { getPesapalTransactionStatus } from '@/lib/api/pesapal';
import { isSafeReferenceId } from '@/lib/server/auth';
import { deductStockForPaidOrders } from '@/lib/server/inventory';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const orderTrackingId = url.searchParams.get('OrderTrackingId');
    const orderNotificationType = url.searchParams.get('OrderNotificationType');

    let bodyPayload: Record<string, unknown> = {};
    try {
      bodyPayload = await request.json();
    } catch {
      // Body may be empty in some Pesapal IPN webhook variants
    }

    const trackingId = String(orderTrackingId || bodyPayload?.OrderTrackingId || '').trim();
    if (!trackingId) {
      return NextResponse.json({ error: 'OrderTrackingId is required' }, { status: 400 });
    }

    const supabase = getServiceSupabase();

    // 1. Query Pesapal directly to verify authentic transaction status, reference, and amount
    let transactionStatus;
    try {
      transactionStatus = await getPesapalTransactionStatus(trackingId);
    } catch (statusErr: any) {
      console.error('Error querying Pesapal transaction status:', statusErr);
      return NextResponse.json({ error: 'Failed to verify transaction with Pesapal' }, { status: 502 });
    }

    // SECURITY: Exclusively trust merchant_reference returned by Pesapal's verified API response
    const targetReference = String(transactionStatus.merchant_reference || '').trim();

    const isPesapalCompleted =
      transactionStatus.status_code === 1 ||
      (transactionStatus.payment_status_description || '').toLowerCase() === 'completed';

    const isFailed =
      transactionStatus.status_code === 2 ||
      transactionStatus.status_code === 3 ||
      (transactionStatus.payment_status_description || '').toLowerCase() === 'failed';

    const timestamp = new Date().toISOString();

    // 2. Log IPN notification in Supabase
    const logId = `ipn_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    await supabase.from('pesapal_ipn_logs').insert({
      id: logId,
      order_tracking_id: trackingId,
      order_merchant_reference: targetReference,
      ipn_status: transactionStatus.payment_status_description || 'UNKNOWN',
      payload: {
        notificationType: orderNotificationType,
        transactionStatus,
        receivedAt: timestamp,
      },
    });

    if (targetReference && isSafeReferenceId(targetReference)) {
      let { data: checkout } = await supabase
        .from('checkouts')
        .select('id, total_amount, payment_status')
        .eq('id', targetReference)
        .maybeSingle();

      if (!checkout) {
        const { data: byRef } = await supabase
          .from('checkouts')
          .select('id, total_amount, payment_status')
          .eq('payment_reference', targetReference)
          .maybeSingle();
        checkout = byRef;
      }

      if (checkout) {
        const paidAmount = Number(transactionStatus.amount || 0);
        const expectedAmount = Number(checkout.total_amount || 0);
        const paidCurrency = (transactionStatus.currency || 'KES').toUpperCase();
        const isCompleted =
          isPesapalCompleted &&
          paidCurrency === 'KES' &&
          Number.isFinite(paidAmount) &&
          paidAmount + 1 >= expectedAmount;

        if (isPesapalCompleted && !isCompleted) {
          console.error(
            `Pesapal amount/currency mismatch for ${checkout.id}: paid=${paidAmount} ${paidCurrency}, expected=${expectedAmount} KES`
          );
        }

        const paymentStatus = isCompleted ? 'completed' : isFailed ? 'failed' : 'pending';
        const orderStatus = isCompleted ? 'paid' : isFailed ? 'cancelled' : 'pending';

        await supabase
          .from('checkouts')
          .update({
            payment_status: paymentStatus,
            status: isCompleted ? 'completed' : isFailed ? 'failed' : 'pending',
            pesapal_tracking_id: trackingId,
            updated_at: timestamp,
          })
          .eq('id', checkout.id)
          .neq('payment_status', 'completed');

        const { data: updatedOrders } = await supabase
          .from('orders')
          .update({
            payment_status: paymentStatus,
            status: orderStatus,
            pesapal_tracking_id: trackingId,
            updated_at: timestamp,
          })
          .eq('checkout_id', checkout.id)
          .neq('payment_status', 'completed')
          .select('items, user_id');

        if (isCompleted && updatedOrders && updatedOrders.length > 0) {
          await deductStockForPaidOrders(updatedOrders, timestamp);
        }
      }
    }

    return NextResponse.json({
      orderNotificationType: orderNotificationType || 'IPNCHANGE',
      orderTrackingId: trackingId,
      orderMerchantReference: targetReference,
      status: 200,
    });
  } catch (err: any) {
    console.error('Error handling Pesapal IPN:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return POST(request);
}
