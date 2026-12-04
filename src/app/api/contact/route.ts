import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';

    if (!name || !email || !rawMessage) {
      return NextResponse.json({ error: 'Name, email, and message are required' }, { status: 400 });
    }

    if (!EMAIL_RE.test(email) || email.length > 255) {
      return NextResponse.json({ error: 'Please provide a valid email address' }, { status: 400 });
    }

    const fullMessage = subject ? `[${subject}] ${rawMessage}` : rawMessage;

    const supabase = getServiceSupabase();
    const id = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const { error } = await supabase.from('contact_messages').insert({
      id,
      name: name.slice(0, 255),
      email,
      message: fullMessage.slice(0, 5000),
      created_at: new Date().toISOString(),
    });

    if (error) throw error;

    return NextResponse.json({ success: true, message: 'Message sent successfully' });
  } catch (error: any) {
    console.error('Error submitting contact message:', error);
    return NextResponse.json({ error: error.message || 'Failed to send message' }, { status: 500 });
  }
}
