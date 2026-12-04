import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { requireRole } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const roleCheck = await requireRole(request, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const uid = roleCheck.auth.uid;
    const body = await request.json();
    const supabase = getServiceSupabase();

    const { rawDetails, generatedJson, productId } = body;

    if (!rawDetails || !generatedJson) {
      return NextResponse.json({ error: 'rawDetails and generatedJson are required' }, { status: 400 });
    }

    const id = `ai_fill_${uid}`;

    const { data, error } = await supabase
      .from('ai_fills')
      .upsert({
        id,
        merchant_id: uid,
        product_id: productId || null,
        raw_details: rawDetails,
        generated_json: generatedJson,
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error('Error in POST /api/ai-fills/auto-save:', error);
    return NextResponse.json({ error: error.message || 'Failed to save auto-fill data' }, { status: 500 });
  }
}
