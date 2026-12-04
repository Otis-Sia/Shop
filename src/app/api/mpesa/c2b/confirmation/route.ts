import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { constantTimeEqual, isSafeReferenceId, readRuntimeEnv } from '@/lib/server/auth';
import { deductStockForPaidOrders } from '@/lib/server/inventory';

export const dynamic = 'force-dynamic';

/**
 * Safaricom Daraja C2B Confirmation Endpoint
 * Invoked by Daraja once money has been received via Paybill or Till.
 */
export async function POST(request: Request) {
  try {
    const configuredSecret = readRuntimeEnv('DARAJA_CALLBACK_SECRET');
    if (configuredSecret) {
      const url = new URL(request.url);
      const incomingSecret =
        url.searchParams.get('secret') || request.headers.get('x-callback-secret') || '';
      if (!incomingSecret || !constantTimeEqual(incomingSecret, configuredSecret)) {
        console.warn('Unauthorized C2B confirmation attempt.');
        return NextResponse.json({ ResultCode: 1, ResultDesc: 'Unauthorized' }, { status: 401 });
      }
    } else if (process.env.NODE_ENV === 'production') {
      console.error('DARAJA_CALLBACK_SECRET is not configured in production.');
      return NextResponse.json({ ResultCode: 1, ResultDesc: 'Webhook secret not configured' }, { status: 503 });
    }

    const payload = await request.json();
    const {
      TransactionType,
      TransID,
      TransTime,
      TransAmount,
      BusinessShortCode,
      BillRefNumber,
      InvoiceNumber,
      OrgAccountBalance,
      ThirdPartyTransID,
      MSISDN,
      FirstName,
      MiddleName,
      LastName,
    } = payload || {};

    if (!TransID) {
      return NextResponse.json({ ResultCode: 1, ResultDesc: 'Missing TransID' }, { status: 400 });
    }

    const paidAmount = TransAmount ? Number(TransAmount) : 0;
    const supabase = getServiceSupabase();
    const timestamp = new Date().toISOString();

    // 1. Record transaction in mpesa_c2b_transactions
    const logId = `c2b_${TransID}_${Date.now()}`;
    const { error: insertErr } = await supabase.from('mpesa_c2b_transactions').upsert(
      {
        id: logId,
        transaction_type: TransactionType || null,
        trans_id: TransID,
        trans_time: TransTime ? String(TransTime) : null,
        trans_amount: Number.isFinite(paidAmount) ? paidAmount : 0,
        business_short_code: BusinessShortCode ? String(BusinessShortCode) : null,
        bill_ref_number: BillRefNumber ? String(BillRefNumber) : null,
        invoice_number: InvoiceNumber ? String(InvoiceNumber) : null,
        org_account_balance: OrgAccountBalance ? String(OrgAccountBalance) : null,
        third_party_trans_id: ThirdPartyTransID ? String(ThirdPartyTransID) : null,
        msisdn: MSISDN ? String(MSISDN) : null,
        first_name: FirstName || null,
        middle_name: MiddleName || null,
        last_name: LastName || null,
        raw_payload: payload,
        created_at: timestamp,
      },
      { onConflict: 'trans_id' }
    );

    if (insertErr) {
      console.error('Error logging C2B transaction:', insertErr);
    }

    // 2. Reconcile with pending checkouts or orders if BillRefNumber matches & paidAmount >= total
    const ref = BillRefNumber ? String(BillRefNumber).trim() : '';
    if (ref && isSafeReferenceId(ref)) {
      let { data: checkout } = await supabase
        .from('checkouts')
        .select('id, total_amount, payment_status')
        .eq('id', ref)
        .maybeSingle();

      if (!checkout) {
        const { data: byRef } = await supabase
          .from('checkouts')
          .select('id, total_amount, payment_status')
          .eq('payment_reference', ref)
          .maybeSingle();
        checkout = byRef;
      }

      if (checkout) {
        const expectedTotal = Number(checkout.total_amount || 0);
        if (paidAmount + 1 >= expectedTotal) {
          await supabase
            .from('checkouts')
            .update({
              payment_status: 'completed',
              status: 'completed',
              mpesa_receipt_number: TransID,
              updated_at: timestamp,
            })
            .eq('id', checkout.id)
            .neq('payment_status', 'completed');

          const { data: updatedOrders } = await supabase
            .from('orders')
            .update({
              payment_status: 'completed',
              status: 'paid',
              mpesa_receipt_number: TransID,
              updated_at: timestamp,
            })
            .eq('checkout_id', checkout.id)
            .neq('payment_status', 'completed')
            .select('items, user_id');

          if (updatedOrders && updatedOrders.length > 0) {
            await deductStockForPaidOrders(updatedOrders, timestamp);
          }
        } else {
          console.warn(
            `C2B payment underpayment for checkout ${checkout.id}: paid=${paidAmount}, expected=${expectedTotal}`
          );
        }
      } else {
        // Fallback: direct order ID lookup
        const { data: order } = await supabase
          .from('orders')
          .select('id, total_amount, payment_status')
          .eq('id', ref)
          .maybeSingle();

        if (order && paidAmount + 1 >= Number(order.total_amount || 0)) {
          const { data: updatedOrders } = await supabase
            .from('orders')
            .update({
              payment_status: 'completed',
              status: 'paid',
              mpesa_receipt_number: TransID,
              updated_at: timestamp,
            })
            .eq('id', order.id)
            .neq('payment_status', 'completed')
            .select('items, user_id');

          if (updatedOrders && updatedOrders.length > 0) {
            await deductStockForPaidOrders(updatedOrders, timestamp);
          }
        }
      }
    }

    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Confirmation received successfully',
    });
  } catch (error: any) {
    console.error('Error processing C2B confirmation:', error);
    return NextResponse.json(
      { ResultCode: 1, ResultDesc: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
