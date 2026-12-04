import { NextResponse } from 'next/server';
import { searchProductImages } from '@/lib/images/search';
import { requireRole } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const roleCheck = await requireRole(req, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const { query, count = 6 } = await req.json();
    if (!query || !String(query).trim()) {
      return NextResponse.json({ error: 'Search query is required.' }, { status: 400 });
    }

    const safeCount = Math.min(12, Math.max(1, Number(count) || 6));
    const images = await searchProductImages(String(query), safeCount);
    return NextResponse.json({ success: true, images });
  } catch (error: any) {
    console.error('Image Search API Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to search images' }, { status: 500 });
  }
}
