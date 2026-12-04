import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { constantTimeEqual, isSafeReferenceId, readRuntimeEnv } from '@/lib/server/auth';
import { deductStockForPaidOrders } from '@/lib/server/inventory';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    // Secret verification to prevent forged webhook calls
    const configuredSecret = readRuntimeEnv('DARAJA_CALLBACK_SECRET');
    if (configuredSecret) {
      const url = new URL(request.url);
      const incomingSecret =
        url.searchParams.get('secret') || request.headers.get('x-callback-secret') || '';
      if (!incomingSecret || !constantTimeEqual(incomingSecret, configuredSecret)) {
        console.warn('Unauthorized M-Pesa callback attempt detected.');
        return NextResponse.json({ ResultCode: 1, ResultDesc: 'Unauthorized' }, { status: 401 });
      }
    } else if (process.env.NODE_ENV === 'production') {
      console.error('DARAJA_CALLBACK_SECRET is not configured in production; rejecting callback.');
      return NextResponse.json({ ResultCode: 1, ResultDesc: 'Webhook secret not configured' }, { status: 503 });
    }

    const body = await request.json();
    const stkCallback = body?.Body?.stkCallback;

    if (!stkCallback) {
      return NextResponse.json({ ResultCode: 1, ResultDesc: 'Missing stkCallback body' }, { status: 400 });
    }

    const {
      MerchantRequestID,
      CheckoutRequestID,
      ResultCode,
      ResultDesc,
      CallbackMetadata,
    } = stkCallback;

    if (!CheckoutRequestID || !isSafeReferenceId(String(CheckoutRequestID))) {
      return NextResponse.json({ ResultCode: 1, ResultDesc: 'Invalid CheckoutRequestID' }, { status: 400 });
    }

    const safeReqId = String(CheckoutRequestID);
    const supabase = getServiceSupabase();

    // Parse metadata items if payment was successful (ResultCode === 0)
    let amount: number | null = null;
    let mpesaReceiptNumber: string | null = null;
    let phoneNumber: string | null = null;

    if (ResultCode === 0 && Array.isArray(CallbackMetadata?.Item)) {
      for (const item of CallbackMetadata.Item) {
        if (item.Name === 'Amount') amount = Number(item.Value);
        if (item.Name === 'MpesaReceiptNumber') mpesaReceiptNumber = String(item.Value);
        if (item.Name === 'PhoneNumber') phoneNumber = String(item.Value);
      }
    }

    const timestamp = new Date().toISOString();

    // 1. Log incoming Daraja notification
    const logId = `mpesa_log_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const { error: logErr } = await supabase.from('mpesa_transaction_logs').insert({
      id: logId,
      merchant_request_id: MerchantRequestID,
      checkout_request_id: safeReqId,
      result_code: ResultCode,
      result_desc: ResultDesc,
      mpesa_receipt_number: mpesaReceiptNumber,
      amount,
      phone_number: phoneNumber,
      payload: body,
      created_at: timestamp,
    });

    if (logErr) {
      console.error('Error logging M-Pesa transaction:', logErr);
    }

    // 2. Find matching checkout safely via parameterized .eq() lookups
    let { data: checkout } = await supabase
      .from('checkouts')
      .select('id, total_amount, payment_status')
      .eq('mpesa_request_id', safeReqId)
      .maybeSingle();

    if (!checkout) {
      const { data: byRef } = await supabase
        .from('checkouts')
        .select('id, total_amount, payment_status')
        .eq('payment_reference', safeReqId)
        .maybeSingle();
      checkout = byRef;
    }

    const isDarajaSuccess = Number(ResultCode) === 0;
    // Allow 1 KES tolerance since Daraja STK Push rounds amounts to nearest integer KES
    const expectedAmount = checkout ? Math.max(1, Math.round(Number(checkout.total_amount || 0))) : 0;
    const amountSufficient =
      !checkout ||
      (amount !== null && Number.isFinite(amount) && amount + 1 >= expectedAmount);

    const isSuccess = isDarajaSuccess && amountSufficient;
    if (isDarajaSuccess && !amountSufficient) {
      console.error(
        `M-Pesa amount mismatch for ${safeReqId}: paid=${amount}, expected=${expectedAmount}`
      );
    }

    const paymentStatus = isSuccess ? 'completed' : 'failed';
    const orderStatus = isSuccess ? 'paid' : 'cancelled';

    // 3. Idempotent update of checkout & orders (never overwrite an already-completed payment)
    if (checkout) {
      await supabase
        .from('checkouts')
        .update({
          payment_status: paymentStatus,
          status: isSuccess ? 'completed' : 'failed',
          mpesa_receipt_number: mpesaReceiptNumber,
          updated_at: timestamp,
        })
        .eq('id', checkout.id)
        .neq('payment_status', 'completed');

      const { data: updatedOrders, error: orderUpErr } = await supabase
        .from('orders')
        .update({
          payment_status: paymentStatus,
          status: orderStatus,
          mpesa_receipt_number: mpesaReceiptNumber,
          updated_at: timestamp,
        })
        .eq('checkout_id', checkout.id)
        .neq('payment_status', 'completed')
        .select('items, user_id');

      if (orderUpErr) {
        console.error('Error updating order records on M-Pesa callback:', orderUpErr);
      }

      if (isSuccess && updatedOrders && updatedOrders.length > 0) {
        await deductStockForPaidOrders(updatedOrders, timestamp);
      }
    }

    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Callback processed successfully',
    });
  } catch (error: any) {
    console.error('Error handling Daraja callback:', error);
    return NextResponse.json(
      { ResultCode: 1, ResultDesc: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
