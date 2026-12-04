import { NextResponse } from 'next/server';
import { listAllStorageFiles, deleteFileFromStorage } from '@/lib/s3';
import { getServiceSupabase } from '@/lib/supabase/server';
import { requireRole } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;

function collectUrlsFromUnknown(value: unknown, target: Set<string>) {
  if (!value) return;
  if (typeof value === 'string') {
    if (value.startsWith('http://') || value.startsWith('https://')) {
      target.add(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectUrlsFromUnknown(item, target);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectUrlsFromUnknown(v, target);
    }
  }
}

export async function POST(request: Request) {
  try {
    const roleCheck = await requireRole(request, ['admin']);
    if (roleCheck.error) return roleCheck.error;

    const supabase = getServiceSupabase();
    const validImageUrls = new Set<string>();

    // 1. Paginate ALL products (including drafts & unapproved) so >1000 rows are never falsely purged
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data: products, error: prodErr } = await supabase
        .from('products')
        .select('image_urls, video_url, media, product_variants(image_url, images)')
        .range(from, from + PAGE_SIZE - 1);

      if (prodErr) {
        console.error('Failed to paginate products during cleanup:', prodErr);
        return NextResponse.json(
          { error: 'Aborted cleanup to protect product media assets' },
          { status: 500 }
        );
      }

      if (!products || products.length === 0) break;

      for (const p of products as any[]) {
        if (p.video_url) validImageUrls.add(p.video_url);
        if (Array.isArray(p.image_urls)) {
          p.image_urls.forEach((url: string) => url && validImageUrls.add(url));
        }
        collectUrlsFromUnknown(p.media, validImageUrls);
        if (Array.isArray(p.product_variants)) {
          for (const v of p.product_variants) {
            if (v?.image_url) validImageUrls.add(v.image_url);
            collectUrlsFromUnknown(v?.images, validImageUrls);
          }
        }
      }

      if (products.length < PAGE_SIZE) break;
    }

    // 2. Paginate ALL user logos & banners
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data: users, error: userErr } = await supabase
        .from('users')
        .select('logo_url, banner_url')
        .range(from, from + PAGE_SIZE - 1);

      if (userErr) {
        console.error('Failed to fetch user branding URLs during cleanup:', userErr);
        return NextResponse.json(
          { error: 'Aborted cleanup to protect user branding assets' },
          { status: 500 }
        );
      }

      if (!users || users.length === 0) break;

      for (const u of users as any[]) {
        if (u.logo_url) validImageUrls.add(u.logo_url);
        if (u.banner_url) validImageUrls.add(u.banner_url);
      }

      if (users.length < PAGE_SIZE) break;
    }

    // 3. Preserve URLs referenced in active drafts & templates
    const { data: drafts } = await supabase.from('drafts').select('edit_form');
    if (drafts) collectUrlsFromUnknown(drafts, validImageUrls);

    const { data: templates } = await supabase.from('product_templates').select('data');
    if (templates) collectUrlsFromUnknown(templates, validImageUrls);

    // 4. Fetch all files from Cloudflare R2 bucket
    const allStorageFiles = await listAllStorageFiles();

    // 5. Identify and delete orphaned files
    const orphanedFiles = allStorageFiles.filter((fileUrl) => !validImageUrls.has(fileUrl));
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
