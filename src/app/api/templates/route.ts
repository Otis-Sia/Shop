import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { requireRole } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const roleCheck = await requireRole(request, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const uid = roleCheck.auth.uid;
    const supabase = getServiceSupabase();

    const { data: templates, error } = await supabase
      .from('product_templates')
      .select('*')
      .eq('merchant_id', uid)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const formatted = (templates || []).map((t: any) => ({
      id: t.id,
      merchantId: t.merchant_id,
      name: t.name,
      data: typeof t.data === 'string' ? JSON.parse(t.data) : t.data,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    }));

    return NextResponse.json({ templates: formatted });
  } catch (error: any) {
    console.error('Error in GET /api/templates:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch templates' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const roleCheck = await requireRole(request, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const { uid, isAdmin } = roleCheck.auth;
    const body = await request.json();
    const supabase = getServiceSupabase();

    const requestedId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;

    if (requestedId) {
      // Prevent cross-merchant template hijacking IDOR
      const { data: existing } = await supabase
        .from('product_templates')
        .select('id, merchant_id')
        .eq('id', requestedId)
        .maybeSingle();

      if (existing && existing.merchant_id !== uid && !isAdmin) {
        return NextResponse.json({ error: 'Forbidden: You do not own this template' }, { status: 403 });
      }
    }

    const templateId = requestedId || `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('product_templates')
      .upsert({
        id: templateId,
        merchant_id: uid,
        name: body.name || 'Untitled Template',
        data: body.data || {},
        updated_at: now,
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, template: data });
  } catch (error: any) {
    console.error('Error in POST /api/templates:', error);
    return NextResponse.json({ error: error.message || 'Failed to save template' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const roleCheck = await requireRole(request, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const uid = roleCheck.auth.uid;
    const { searchParams } = new URL(request.url);
    const templateId = searchParams.get('id');

    if (!templateId) {
      return NextResponse.json({ error: 'Template ID is required' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { error } = await supabase
      .from('product_templates')
      .delete()
      .eq('id', templateId)
      .eq('merchant_id', uid);

    if (error) throw error;

    return NextResponse.json({ success: true, message: 'Template deleted' });
  } catch (error: any) {
    console.error('Error in DELETE /api/templates:', error);
    return NextResponse.json({ error: error.message || 'Failed to delete template' }, { status: 500 });
  }
}
