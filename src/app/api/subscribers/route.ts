import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const { email } = await request.json();
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail) || cleanEmail.length > 255) {
      return NextResponse.json({ error: 'A valid email address is required' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { error } = await supabase.from('contact_messages').insert({
      id: `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      name: 'Newsletter Subscriber',
      email: cleanEmail,
      message: 'Subscribed to newsletter',
      created_at: new Date().toISOString(),
    });

    if (error) {
      console.error('Error inserting subscriber:', error);
      return NextResponse.json({ error: 'Failed to save subscription' }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Subscribed successfully' });
  } catch (error: any) {
    console.error('Error in /api/subscribers:', error);
    return NextResponse.json({ error: error.message || 'Subscription failed' }, { status: 500 });
  }
}
