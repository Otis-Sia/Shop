import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * Safaricom Daraja C2B Confirmation Endpoint
 * Invoked by Daraja once money has been received via Paybill or Till.
 */
export async function POST(request: Request) {
  try {
    const configuredSecret = process.env.DARAJA_CALLBACK_SECRET;
    if (configuredSecret) {
      const url = new URL(request.url);
      const incomingSecret = url.searchParams.get('secret') || request.headers.get('x-callback-secret');
      if (incomingSecret !== configuredSecret) {
        console.warn('Unauthorized C2B confirmation attempt.');
        return NextResponse.json({ ResultCode: 1, ResultDesc: 'Unauthorized' }, { status: 401 });
      }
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
        trans_amount: TransAmount ? Number(TransAmount) : 0,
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

    // 2. Reconcile with pending checkouts or orders if BillRefNumber matches
    const ref = BillRefNumber ? String(BillRefNumber).trim() : '';
    if (ref) {
      // Check checkouts
      const { data: updatedCheckout } = await supabase
        .from('checkouts')
        .update({
          payment_status: 'completed',
          status: 'completed',
          mpesa_receipt_number: TransID,
          updated_at: timestamp,
        })
        .or(`id.eq.${ref},payment_reference.eq.${ref}`)
        .select('id');

      // Update matching orders
      const { data: updatedOrders } = await supabase
        .from('orders')
        .update({
          payment_status: 'completed',
          status: 'paid',
          mpesa_receipt_number: TransID,
          updated_at: timestamp,
        })
        .or(`checkout_id.eq.${ref},id.eq.${ref},payment_reference.eq.${ref}`)
        .select('items');

      // Deduct stock if orders were matched and paid
      if (updatedOrders && updatedOrders.length > 0) {
        for (const ord of updatedOrders) {
          try {
            const orderItems = typeof ord.items === 'string' ? JSON.parse(ord.items) : (ord.items || []);
            for (const item of orderItems) {
              if (item.productId && item.quantity) {
                const { data: prod } = await supabase
                  .from('products')
                  .select('id, stock, track_inventory')
                  .eq('id', item.productId.toString())
                  .maybeSingle();

                if (prod && prod.track_inventory && prod.stock !== null && prod.stock !== undefined) {
                  const newStock = Math.max(0, Number(prod.stock) - Number(item.quantity));
                  await supabase
                    .from('products')
                    .update({ stock: newStock, updated_at: timestamp })
                    .eq('id', prod.id);
                }
              }
            }
          } catch (stockErr) {
            console.error('Error deducting stock on C2B confirmation:', stockErr);
          }
        }
      }
    }

    // Standard Safaricom Daraja acknowledgment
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
