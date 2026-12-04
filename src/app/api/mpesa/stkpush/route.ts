import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { initiateSTKPush, formatMpesaPhoneNumber } from '@/lib/api/daraja';
import { requireAuth } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const uid = authResult.auth.uid;
    const body = await request.json();
    const { checkoutId, phoneNumber, transactionDesc } = body;

    if (!checkoutId || !phoneNumber) {
      return NextResponse.json(
        { error: 'checkoutId and phoneNumber are required' },
        { status: 400 }
      );
    }

    const formattedPhone = formatMpesaPhoneNumber(String(phoneNumber));
    if (!formattedPhone || formattedPhone.length !== 12 || !formattedPhone.startsWith('254')) {
      return NextResponse.json(
        { error: 'Invalid phone number format. Please provide a valid Kenyan mobile number (e.g. 07XXXXXXXX or 01XXXXXXXX).' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    // 1. Fetch checkout details to authoritatively verify amount and ownership
    const { data: checkout, error: chkError } = await supabase
      .from('checkouts')
      .select('*')
      .eq('id', String(checkoutId))
      .maybeSingle();

    if (chkError || !checkout) {
      return NextResponse.json({ error: 'Checkout record not found' }, { status: 404 });
    }

    if (checkout.user_id !== uid) {
      return NextResponse.json({ error: 'Forbidden: You do not own this checkout' }, { status: 403 });
    }

    if (checkout.payment_status === 'completed' || checkout.status === 'completed') {
      return NextResponse.json({ error: 'This checkout has already been paid.' }, { status: 409 });
    }

    // SECURITY: Always derive payment amount exclusively from server-stored checkout.total_amount
    const finalAmount = Number(checkout.total_amount);
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return NextResponse.json({ error: 'Invalid checkout payment amount' }, { status: 400 });
    }

    // 2. Trigger Daraja STK Push
    const accountRef = String(checkoutId).replace(/[^a-zA-Z0-9]/g, '').substring(0, 12);
    const stkResponse = await initiateSTKPush({
      phoneNumber: formattedPhone,
      amount: finalAmount,
      accountReference: accountRef || 'Order',
      transactionDesc: transactionDesc || 'JUJ4 Order',
    });

    const checkoutRequestId = stkResponse.CheckoutRequestID;
    const merchantRequestId = stkResponse.MerchantRequestID;

    // 3. Update checkout and associated orders with mpesa request identifiers
    const timestamp = new Date().toISOString();
    await supabase
      .from('checkouts')
      .update({
        payment_method: 'mpesa',
        mpesa_request_id: checkoutRequestId,
        payment_reference: checkoutRequestId,
        payment_status: 'pending',
        updated_at: timestamp,
      })
      .eq('id', checkout.id);

    await supabase
      .from('orders')
      .update({
        payment_method: 'mpesa',
        mpesa_request_id: checkoutRequestId,
        payment_reference: checkoutRequestId,
        payment_status: 'pending',
        updated_at: timestamp,
      })
      .eq('checkout_id', checkout.id);

    return NextResponse.json({
      success: true,
      checkoutRequestId,
      merchantRequestId,
      responseCode: stkResponse.ResponseCode,
      customerMessage: stkResponse.CustomerMessage,
      checkoutId: checkout.id,
    });
  } catch (error: any) {
    console.error('STK Push initiation error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to initiate M-Pesa payment' },
      { status: 500 }
    );
  }
}
