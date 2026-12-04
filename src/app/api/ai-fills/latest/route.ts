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

    const { data, error } = await supabase
      .from('ai_fills')
      .select('*')
      .eq('merchant_id', uid)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    return NextResponse.json({ data: data || null });
  } catch (error: any) {
    console.error('Error in GET /api/ai-fills/latest:', error);
    return NextResponse.json({ error: error.message || 'Failed to fetch auto-fill data' }, { status: 500 });
  }
}
