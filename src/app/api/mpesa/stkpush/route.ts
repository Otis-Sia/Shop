import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';
import { initiateSTKPush, formatMpesaPhoneNumber } from '@/lib/api/daraja';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized: Missing or invalid token' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    let decodedToken;
    try {
      decodedToken = await verifyIdToken(token);
    } catch (authError) {
      console.error('Invalid token in stkpush:', authError);
      return NextResponse.json({ error: 'Unauthorized: Invalid authentication session' }, { status: 401 });
    }

    const body = await request.json();
    const { checkoutId, phoneNumber, amount, transactionDesc } = body;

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

    // 1. Fetch checkout details to verify amount and ownership
    const { data: checkout, error: chkError } = await supabase
      .from('checkouts')
      .select('*')
      .eq('id', checkoutId)
      .maybeSingle();

    if (chkError || !checkout) {
      return NextResponse.json({ error: 'Checkout record not found' }, { status: 404 });
    }

    if (checkout.user_id !== decodedToken.sub) {
      return NextResponse.json({ error: 'Forbidden: You do not own this checkout' }, { status: 403 });
    }

    const finalAmount = amount ? Number(amount) : Number(checkout.total_amount || 1);
    if (isNaN(finalAmount) || finalAmount <= 0) {
      return NextResponse.json({ error: 'Invalid payment amount' }, { status: 400 });
    }

    // 2. Trigger Daraja STK Push
    const accountRef = checkoutId.replace(/[^a-zA-Z0-9]/g, '').substring(0, 12);
    const stkResponse = await initiateSTKPush({
      phoneNumber: formattedPhone,
      amount: finalAmount,
      accountReference: accountRef || 'Order',
      transactionDesc: transactionDesc || 'Shop Order',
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
      .eq('id', checkoutId);

    await supabase
      .from('orders')
      .update({
        payment_method: 'mpesa',
        mpesa_request_id: checkoutRequestId,
        payment_reference: checkoutRequestId,
        payment_status: 'pending',
        updated_at: timestamp,
      })
      .eq('checkout_id', checkoutId);

    return NextResponse.json({
      success: true,
      checkoutRequestId,
      merchantRequestId,
      responseCode: stkResponse.ResponseCode,
      customerMessage: stkResponse.CustomerMessage,
      checkoutId,
    });
  } catch (error: any) {
    console.error('STK Push initiation error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to initiate M-Pesa payment' },
      { status: 500 }
    );
  }
}

