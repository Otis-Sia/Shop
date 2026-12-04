import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { constantTimeEqual, isSafeReferenceId, readRuntimeEnv } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

/**
 * Safaricom Daraja C2B Validation Endpoint
 * Invoked by Daraja before a customer-to-business transaction is committed.
 */
export async function POST(request: Request) {
  try {
    const configuredSecret = readRuntimeEnv('DARAJA_CALLBACK_SECRET');
    if (configuredSecret) {
      const url = new URL(request.url);
      const incomingSecret =
        url.searchParams.get('secret') || request.headers.get('x-callback-secret') || '';
      if (!incomingSecret || !constantTimeEqual(incomingSecret, configuredSecret)) {
        console.warn('Unauthorized C2B validation attempt.');
        return NextResponse.json({ ResultCode: 'C2B00016', ResultDesc: 'Unauthorized' }, { status: 401 });
      }
    } else if (process.env.NODE_ENV === 'production') {
      console.error('DARAJA_CALLBACK_SECRET is not configured in production.');
      return NextResponse.json({ ResultCode: 'C2B00016', ResultDesc: 'Webhook secret not configured' }, { status: 503 });
    }

    const payload = await request.json();
    const { BillRefNumber, TransAmount } = payload || {};

    const isStrict = readRuntimeEnv('DARAJA_C2B_STRICT_VALIDATION') === 'true';

    if (isStrict && BillRefNumber) {
      const sanitizedRef = String(BillRefNumber).trim();
      if (!isSafeReferenceId(sanitizedRef)) {
        return NextResponse.json({
          ResultCode: 'C2B00012',
          ResultDesc: 'Invalid Account Reference',
        });
      }

      const supabase = getServiceSupabase();
      const paidAmount = Number(TransAmount || 0);

      const { data: checkout } = await supabase
        .from('checkouts')
        .select('id, payment_status, total_amount')
        .eq('id', sanitizedRef)
        .maybeSingle();

      if (!checkout) {
        const { data: order } = await supabase
          .from('orders')
          .select('id, payment_status, total_amount')
          .eq('id', sanitizedRef)
          .maybeSingle();

        if (!order) {
          return NextResponse.json({
            ResultCode: 'C2B00012',
            ResultDesc: 'Invalid Account: Order reference not found',
          });
        }

        if (order.payment_status === 'completed') {
          return NextResponse.json({
            ResultCode: 'C2B00013',
            ResultDesc: 'Order already paid',
          });
        }

        const expectedOrderAmount = Number(order.total_amount || 0);
        if (paidAmount + 1 < expectedOrderAmount) {
          return NextResponse.json({
            ResultCode: 'C2B00013',
            ResultDesc: 'Invalid Amount: Paid amount is less than order total',
          });
        }
      } else {
        if (checkout.payment_status === 'completed') {
          return NextResponse.json({
            ResultCode: 'C2B00013',
            ResultDesc: 'Checkout already paid',
          });
        }

        const expectedCheckoutAmount = Number(checkout.total_amount || 0);
        if (paidAmount + 1 < expectedCheckoutAmount) {
          return NextResponse.json({
            ResultCode: 'C2B00013',
            ResultDesc: 'Invalid Amount: Paid amount is less than checkout total',
          });
        }
      }
    }

    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });
  } catch (error: any) {
    console.error('Error handling C2B validation:', error);
    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Accepted with warning',
    });
  }
}
