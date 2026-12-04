import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { verifyRequestAuth, requireAuth } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

const mapDbUserToFullUser = (row: any) => {
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    first_name: row.first_name || '',
    last_name: row.last_name || '',
    display_name: row.display_name || `${row.first_name || ''} ${row.last_name || ''}`.trim(),
    username: row.username || '',
    location: row.location || '',
    phone: row.phone || '',
    role: row.role || 'customer',
    merchantStatus: row.merchant_status || null,
    storeName: row.store_name || '',
    storeDescription: row.store_description || '',
    businessCategories: row.business_categories || [],
    businessType: row.business_type || '',
    offeringType: row.offering_type || 'goods',
    industry: row.industry || '',
    storeContactEmail: row.store_contact_email || '',
    storeContactPhone: row.store_contact_phone || '',
    socialMediaLinks: row.social_media_links || {},
    logoUrl: row.logo_url || '',
    bannerUrl: row.banner_url || '',
    onboardingComplete: row.onboarding_complete || false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapDbUserToPublicStoreProfile = (row: any) => {
  if (!row) return null;
  return {
    uid: row.uid,
    storeName: row.store_name || '',
    storeDescription: row.store_description || '',
    logoUrl: row.logo_url || '',
    bannerUrl: row.banner_url || '',
    merchantStatus: row.merchant_status || null,
  };
};

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const queryUid = searchParams.get('uid');

    const auth = await verifyRequestAuth(request);
    const authenticatedUid = auth?.uid || null;

    const targetUid = queryUid || authenticatedUid;
    if (!targetUid) {
      return NextResponse.json({ error: 'UID or valid Authorization token is required' }, { status: 400 });
    }

    const supabase = getServiceSupabase();

    // Determine whether requester is authorized to view private PII fields
    let canViewPrivate = Boolean(authenticatedUid && authenticatedUid === targetUid);
    if (!canViewPrivate && authenticatedUid) {
      const { data: requesterProfile } = await supabase
        .from('users')
        .select('role')
        .eq('uid', authenticatedUid)
        .maybeSingle();
      if (requesterProfile?.role === 'admin') {
        canViewPrivate = true;
      }
    }

    const { data, error } = await supabase
      .from('users')
      .select(
        canViewPrivate
          ? '*'
          : 'uid, store_name, store_description, logo_url, banner_url, merchant_status'
      )
      .eq('uid', targetUid)
      .maybeSingle();

    if (error) {
      console.error('Supabase get user error:', error);
      return NextResponse.json({ error: 'Failed to load profile' }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ user: null }, { status: 200 });
    }

    return NextResponse.json({
      user: canViewPrivate ? mapDbUserToFullUser(data) : mapDbUserToPublicStoreProfile(data),
    });
  } catch (error: any) {
    console.error('Error fetching user profile:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const { uid, email: tokenEmail } = authResult.auth;
    const body = await request.json();

    const supabase = getServiceSupabase();

    // Check existing user to prevent privilege escalation and preserve authoritative role/email
    const { data: existingUser, error: existingErr } = await supabase
      .from('users')
      .select('uid, email, role, merchant_status')
      .eq('uid', uid)
      .maybeSingle();

    if (existingErr) {
      throw existingErr;
    }

    const dbPayload: Record<string, unknown> = {
      uid,
      updated_at: new Date().toISOString(),
    };

    // Never allow client to blank out an existing email or spoof token email
    const resolvedEmail = tokenEmail || existingUser?.email || (typeof body.email === 'string' ? body.email.trim() : '');
    if (resolvedEmail) {
      dbPayload.email = resolvedEmail;
    }

    if (body.first_name !== undefined) dbPayload.first_name = String(body.first_name ?? '').slice(0, 255);
    if (body.last_name !== undefined) dbPayload.last_name = String(body.last_name ?? '').slice(0, 255);
    if (body.display_name !== undefined) {
      dbPayload.display_name = String(body.display_name ?? '').slice(0, 255);
    } else if (body.first_name || body.last_name) {
      dbPayload.display_name = `${body.first_name || ''} ${body.last_name || ''}`.trim().slice(0, 255);
    }
    if (body.username !== undefined) dbPayload.username = String(body.username ?? '').slice(0, 255);
    if (body.location !== undefined) dbPayload.location = String(body.location ?? '').slice(0, 255);
    if (body.phone !== undefined) dbPayload.phone = String(body.phone ?? '').slice(0, 50);

    // SECURITY: Never accept self-assigned admin role or self-approved merchant status from clients.
    // New accounts always start as 'customer' (or 'merchant' with 'pending' status if explicitly requested at signup).
    // Existing accounts preserve their authoritative role and merchant_status.
    const isAdminOrMerchant = existingUser?.role === 'admin' || existingUser?.role === 'merchant';

    if (isAdminOrMerchant) {
      if (body.storeName !== undefined) dbPayload.store_name = String(body.storeName ?? '').slice(0, 255);
      if (body.storeDescription !== undefined) dbPayload.store_description = String(body.storeDescription ?? '');
      if (body.businessCategories !== undefined && Array.isArray(body.businessCategories)) {
        dbPayload.business_categories = body.businessCategories.map(String);
      }
      if (body.businessType !== undefined) dbPayload.business_type = String(body.businessType ?? '').slice(0, 100);
      if (body.industry !== undefined) dbPayload.industry = String(body.industry ?? '').slice(0, 100);
      if (body.storeContactEmail !== undefined) dbPayload.store_contact_email = String(body.storeContactEmail ?? '').slice(0, 255);
      if (body.storeContactPhone !== undefined) dbPayload.store_contact_phone = String(body.storeContactPhone ?? '').slice(0, 50);
      if (body.socialMediaLinks !== undefined && typeof body.socialMediaLinks === 'object' && body.socialMediaLinks !== null) {
        dbPayload.social_media_links = body.socialMediaLinks;
      }
      if (body.logoUrl !== undefined) dbPayload.logo_url = String(body.logoUrl ?? '');
      if (body.bannerUrl !== undefined) dbPayload.banner_url = String(body.bannerUrl ?? '');
      if (body.onboardingComplete !== undefined) dbPayload.onboarding_complete = Boolean(body.onboardingComplete);
    }

    let resultData;
    if (!existingUser) {
      dbPayload.created_at = new Date().toISOString();
      dbPayload.email = resolvedEmail || '';
      dbPayload.role = 'customer';

      const { data, error } = await supabase
        .from('users')
        .insert(dbPayload)
        .select()
        .single();
      if (error) throw error;
      resultData = data;
    } else {
      const { data, error } = await supabase
        .from('users')
        .update(dbPayload)
        .eq('uid', uid)
        .select()
        .single();
      if (error) throw error;
      resultData = data;
    }

    return NextResponse.json({ success: true, user: mapDbUserToFullUser(resultData) });
  } catch (error: any) {
    console.error('Error saving user profile:', error);
    return NextResponse.json({ error: error.message || 'Failed to update profile' }, { status: 500 });
  }
}
