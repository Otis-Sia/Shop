import { NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';
import { getServiceSupabase } from '@/lib/supabase/server';
import { registerC2BUrls } from '@/lib/api/daraja';

export const dynamic = 'force-dynamic';

/**
 * Admin endpoint to register Safaricom Daraja C2B Validation and Confirmation URLs.
 */
export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized: Missing token' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    let decodedToken;
    try {
      decodedToken = await verifyIdToken(token);
    } catch (authErr) {
      console.error('Invalid token in C2B register:', authErr);
      return NextResponse.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
    }

    // Verify user is an admin
    const supabase = getServiceSupabase();
    const { data: userProfile, error: profileErr } = await supabase
      .from('users')
      .select('role')
      .eq('uid', decodedToken.sub)
      .maybeSingle();

    if (profileErr || !userProfile || userProfile.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://juj4.cepine.com';
    const secret = process.env.DARAJA_CALLBACK_SECRET;
    const secretQuery = secret ? `?secret=${encodeURIComponent(secret)}` : '';

    const confirmationUrl = body.confirmationUrl || `${baseUrl}/api/mpesa/c2b/confirmation${secretQuery}`;
    const validationUrl = body.validationUrl || `${baseUrl}/api/mpesa/c2b/validation${secretQuery}`;
    const responseType = body.responseType || 'Completed';
    const shortCode = body.shortCode || process.env.DARAJA_BUSINESS_SHORTCODE;

    const result = await registerC2BUrls({
      shortCode,
      responseType,
      confirmationUrl,
      validationUrl,
    });

    return NextResponse.json({
      success: true,
      message: 'C2B URLs successfully registered with Safaricom Daraja',
      confirmationUrl,
      validationUrl,
      darajaResponse: result,
    });
  } catch (error: any) {
    console.error('Error registering C2B URLs:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to register C2B URLs' },
      { status: 500 }
    );
  }
}
