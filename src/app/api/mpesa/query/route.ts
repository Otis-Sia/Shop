import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { querySTKStatus } from '@/lib/api/daraja';
import { requireAuth } from '@/lib/server/auth';
import { deductStockForPaidOrders } from '@/lib/server/inventory';

export const dynamic = 'force-dynamic';

// Terminal Safaricom STK Push failure codes (user cancelled, timeout, wrong PIN, insufficient funds, etc.)
const TERMINAL_FAILURE_CODES = new Set(['1', '1032', '1037', '2001', '1001', '1019', '1025']);

export async function GET(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const uid = authResult.auth.uid;
    const url = new URL(request.url);
    const checkoutId = url.searchParams.get('checkoutId');
    const checkoutRequestId = url.searchParams.get('checkoutRequestId');

    if (!checkoutId && !checkoutRequestId) {
      return NextResponse.json(
        { error: 'checkoutId or checkoutRequestId is required' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    // 1. Lookup checkout record
    let query = supabase.from('checkouts').select('*');
    if (checkoutId) {
      query = query.eq('id', checkoutId);
    } else if (checkoutRequestId) {
      query = query.eq('mpesa_request_id', checkoutRequestId);
    }

    const { data: checkout, error } = await query.maybeSingle();

    if (error || !checkout) {
      return NextResponse.json({ error: 'Checkout not found' }, { status: 404 });
    }

    // Verify ownership or admin role
    if (checkout.user_id !== uid) {
      const { data: profile } = await supabase
        .from('users')
        .select('role')
        .eq('uid', uid)
        .maybeSingle();
      if (profile?.role !== 'admin') {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    // If already finalized via webhook callback, return immediate state
    if (checkout.payment_status === 'completed' || checkout.payment_status === 'failed') {
      return NextResponse.json({
        status: checkout.payment_status,
        mpesaReceiptNumber: checkout.mpesa_receipt_number || null,
        checkoutId: checkout.id,
      });
    }

    // 2. SECURITY: Always query Daraja using the server-stored checkout.mpesa_request_id
    // Never allow a caller-supplied checkoutRequestId to override another checkout's request ID
    const targetReqId = checkout.mpesa_request_id;
    if (targetReqId) {
      try {
        const queryRes = await querySTKStatus(targetReqId);
        const resCode =
          queryRes.ResultCode !== undefined && queryRes.ResultCode !== null
            ? String(queryRes.ResultCode)
            : null;

        if (resCode === '0') {
          const timestamp = new Date().toISOString();
          await supabase
            .from('checkouts')
            .update({
              payment_status: 'completed',
              status: 'completed',
              updated_at: timestamp,
            })
            .eq('id', checkout.id)
            .neq('payment_status', 'completed');

          const { data: updatedOrders } = await supabase
            .from('orders')
            .update({
              payment_status: 'completed',
              status: 'paid',
              updated_at: timestamp,
            })
            .eq('checkout_id', checkout.id)
            .neq('payment_status', 'completed')
            .select('items, user_id');

          if (updatedOrders && updatedOrders.length > 0) {
            await deductStockForPaidOrders(updatedOrders, timestamp);
          }

          return NextResponse.json({
            status: 'completed',
            checkoutId: checkout.id,
            resultDesc: queryRes.ResultDesc,
          });
        } else if (resCode && TERMINAL_FAILURE_CODES.has(resCode)) {
          const timestamp = new Date().toISOString();
          await supabase
            .from('checkouts')
            .update({
              payment_status: 'failed',
              status: 'failed',
              updated_at: timestamp,
            })
            .eq('id', checkout.id)
            .neq('payment_status', 'completed');

          await supabase
            .from('orders')
            .update({
              payment_status: 'failed',
              status: 'cancelled',
              updated_at: timestamp,
            })
            .eq('checkout_id', checkout.id)
            .neq('payment_status', 'completed');

          return NextResponse.json({
            status: 'failed',
            checkoutId: checkout.id,
            resultDesc: queryRes.ResultDesc,
          });
        }
      } catch (err: any) {
        console.warn('Daraja query status probe:', err?.message);
      }
    }

    return NextResponse.json({
      status: 'pending',
      checkoutId: checkout.id,
    });
  } catch (error: any) {
    console.error('Error querying M-Pesa status:', error);
    return NextResponse.json(
      { error: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
