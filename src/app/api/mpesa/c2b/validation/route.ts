import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * Safaricom Daraja C2B Validation Endpoint
 * Invoked by Daraja before a customer-to-business transaction is committed.
 */
export async function POST(request: Request) {
  try {
    const configuredSecret = process.env.DARAJA_CALLBACK_SECRET;
    if (configuredSecret) {
      const url = new URL(request.url);
      const incomingSecret = url.searchParams.get('secret') || request.headers.get('x-callback-secret');
      if (incomingSecret !== configuredSecret) {
        console.warn('Unauthorized C2B validation attempt.');
        return NextResponse.json({ ResultCode: 'C2B00016', ResultDesc: 'Unauthorized' }, { status: 401 });
      }
    }

    const payload = await request.json();
    const { BillRefNumber, TransAmount } = payload || {};

    const isStrict = process.env.DARAJA_C2B_STRICT_VALIDATION === 'true';

    if (isStrict && BillRefNumber) {
      const supabase = getServiceSupabase();
      const sanitizedRef = String(BillRefNumber).trim();

      // Check if reference matches an existing pending checkout or order
      const { data: checkout } = await supabase
        .from('checkouts')
        .select('id, payment_status, total_amount')
        .eq('id', sanitizedRef)
        .maybeSingle();

      if (!checkout) {
        // Also check orders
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
      } else if (checkout.payment_status === 'completed') {
        return NextResponse.json({
          ResultCode: 'C2B00013',
          ResultDesc: 'Checkout already paid',
        });
      }
    }

    // Default: Accept transaction
    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });
  } catch (error: any) {
    console.error('Error handling C2B validation:', error);
    // In event of server error, accept to avoid customer being blocked or return standard response
    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: 'Accepted with warning',
    });
  }
}
