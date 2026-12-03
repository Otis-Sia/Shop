import { NextResponse } from 'next/server';
import { getProducts } from '@/lib/api/products';
import { listAllStorageFiles, deleteFileFromStorage } from '@/lib/s3';
import { getServiceSupabase } from '@/lib/supabase/server';
import { verifyIdToken } from '@/lib/firebase-auth-edge';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    try {
      await verifyIdToken(token);
    } catch (authError) {
      console.error('Token verification failed:', authError);
      return NextResponse.json({ error: 'Unauthorized - Invalid Token' }, { status: 401 });
    }

    // 1. Fetch all products
    const products = await getProducts();

    // 2. Collect all valid media URLs referenced in the database
    const validImageUrls = new Set<string>();
    products.forEach((p: any) => {
      if (p.image_url) validImageUrls.add(p.image_url);
      if (p.video_url) validImageUrls.add(p.video_url);
      if (p.imageUrls) p.imageUrls.forEach((url: string) => url && validImageUrls.add(url));
      if (p.additional_images) p.additional_images.forEach((url: string) => url && validImageUrls.add(url));
      if (Array.isArray(p.media)) {
        p.media.forEach((m: any) => {
          if (m?.url) validImageUrls.add(m.url);
        });
      }
      if (Array.isArray(p.variants)) {
        p.variants.forEach((v: any) => {
          if (v?.imageUrl) validImageUrls.add(v.imageUrl);
          if (v?.image_url) validImageUrls.add(v.image_url);
          if (Array.isArray(v?.images)) {
            v.images.forEach((img: any) => {
              const url = typeof img === 'string' ? img : img?.url;
              if (url) validImageUrls.add(url);
            });
          }
        });
      }
    });

    // Also preserve merchant profile logos and banners
    try {
      const supabase = getServiceSupabase();
      const { data: users } = await supabase
        .from('users')
        .select('logo_url, banner_url');

      if (users) {
        users.forEach((u: any) => {
          if (u.logo_url) validImageUrls.add(u.logo_url);
          if (u.banner_url) validImageUrls.add(u.banner_url);
        });
      }
    } catch (userFetchErr) {
      console.error('Failed to fetch user branding URLs during cleanup:', userFetchErr);
      return NextResponse.json(
        { error: 'Aborted cleanup to protect user branding assets' },
        { status: 500 }
      );
    }

    // 3. Fetch all files from Cloudflare R2 bucket
    const allStorageFiles = await listAllStorageFiles();

    // 4. Identify orphaned files
    const orphanedFiles = allStorageFiles.filter(fileUrl => !validImageUrls.has(fileUrl));

    // 5. Delete orphaned files
    let deletedCount = 0;
    if (orphanedFiles.length > 0) {
      await Promise.all(
        orphanedFiles.map(async (fileUrl) => {
          await deleteFileFromStorage(fileUrl);
          deletedCount++;
        })
      );
    }

    return NextResponse.json({
      message: 'Cleanup successful',
      totalStorageFiles: allStorageFiles.length,
      validReferencedImages: validImageUrls.size,
      orphanedFilesDeleted: deletedCount,
    });
  } catch (error: any) {
    console.error('Error during image cleanup:', error);
    return NextResponse.json(
      { error: 'Cleanup failed', details: error.message },
      { status: 500 }
    );
  }
}
