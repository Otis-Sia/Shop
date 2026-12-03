import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { email } = body;

    if (!email) {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 });
    }

    const cleanEmail = email.toLowerCase().trim();
    const supabase = getServiceSupabase();

    const { data: user, error } = await supabase
      .from('users')
      .select('uid')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (error) {
      console.error('Error checking user email in Supabase:', error);
      return NextResponse.json(
        { error: 'Internal Server Error', details: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ exists: !!user });
  } catch (error: any) {
    console.error('Error checking email existence on server:', error);
    return NextResponse.json(
      { error: 'Internal Server Error', details: error.message || String(error) }, 
      { status: 500 }
    );
  }
}
