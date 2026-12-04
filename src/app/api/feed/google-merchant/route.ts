import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase/server';
import { sanitizeCatalogImageUrls } from '@/lib/images/catalog-images';
import { isSaleActive } from '@/lib/pricing/resolve-price';

export const dynamic = 'force-dynamic';

function escapeXml(unsafe: string) {
  if (!unsafe) return '';
  return unsafe.replace(/[<>&'"]/g, function (c) {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

export async function GET(req: Request) {
  try {
    const supabase = getServiceSupabase();

    // Fetch non-archived products
    const { data: products, error } = await supabase
      .from('products')
      .select('*');

    if (error) {
      console.error('Error fetching products for GMC feed:', error);
      return new NextResponse('Internal Server Error', { status: 500 });
    }

    const url = new URL(req.url);
    const defaultOrigin = `${url.protocol}//${url.host}`;
    const baseUrl = (
      process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      (defaultOrigin.includes('localhost') ? defaultOrigin : 'https://juj4.cepine.com')
    ).replace(/\/+$/, '');

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>JUJ4 Store Products</title>
    <link>${escapeXml(baseUrl)}</link>
    <description>Product feed for Google Merchant Center</description>
`;

    if (products && products.length > 0) {
      for (const product of products) {
        if (product.status === 'archived') continue;

        const priceNum = Number(product.price || 0);
        if (!Number.isFinite(priceNum) || priceNum <= 0) continue;

        const price = priceNum.toFixed(2);
        const salePriceNum = product.sale_price ? Number(product.sale_price) : null;
        const hasActiveSale =
          salePriceNum !== null &&
          Number.isFinite(salePriceNum) &&
          salePriceNum > 0 &&
          salePriceNum < priceNum &&
          isSaleActive(product.sale_start_date, product.sale_end_date);
        const currency = 'KES';

        const link = `${baseUrl}/products/${encodeURIComponent(String(product.id))}`;
        const rawImageUrls = Array.isArray(product.image_urls) ? product.image_urls : [];
        const sanitizedImages = sanitizeCatalogImageUrls(rawImageUrls);
        const mainImage = sanitizedImages[0] || '';
        if (!mainImage) continue;

        const isTracked = product.track_inventory !== false;
        const inStock =
          !isTracked ||
          product.allow_backorders ||
          product.stock === null ||
          product.stock === undefined ||
          Number(product.stock) > 0;
        const availability = inStock ? 'in stock' : 'out of stock';

        xml += `    <item>
      <g:id>${escapeXml(String(product.id))}</g:id>
      <g:title>${escapeXml(product.name || '')}</g:title>
      <g:description>${escapeXml(product.description || product.short_description || product.name || '')}</g:description>
      <g:link>${escapeXml(link)}</g:link>
      <g:image_link>${escapeXml(mainImage)}</g:image_link>
      <g:condition>new</g:condition>
      <g:availability>${availability}</g:availability>
      <g:price>${price} ${currency}</g:price>
`;

        if (hasActiveSale && salePriceNum !== null) {
          xml += `      <g:sale_price>${salePriceNum.toFixed(2)} ${currency}</g:sale_price>\n`;
        }

        const hasValidBrand = Boolean(product.brand && product.brand.trim().toLowerCase() !== 'generic');
        if (hasValidBrand) {
          xml += `      <g:brand>${escapeXml(product.brand.trim())}</g:brand>\n`;
        }

        const hasValidMpn = Boolean(product.sku && String(product.sku).trim());
        if (hasValidMpn) {
          xml += `      <g:mpn>${escapeXml(String(product.sku).trim())}</g:mpn>\n`;
        }

        if (sanitizedImages.length > 1) {
          sanitizedImages.slice(1, 11).forEach((imgUrl: string) => {
            if (imgUrl) {
              xml += `      <g:additional_image_link>${escapeXml(imgUrl)}</g:additional_image_link>\n`;
            }
          });
        }

        if (product.weight) {
          const weightUnit = product.weight_unit || 'kg';
          xml += `      <g:shipping_weight>${Number(product.weight)} ${escapeXml(weightUnit)}</g:shipping_weight>\n`;
        }

        xml += `      <g:identifier_exists>${hasValidBrand && hasValidMpn ? 'true' : 'false'}</g:identifier_exists>\n`;

        const category = product.category || 'General';
        const groupCategory = product.group_category || '';
        const fullProductType = groupCategory
          ? `${escapeXml(groupCategory)} &gt; ${escapeXml(category)}`
          : escapeXml(category);

        xml += `      <g:product_type>${fullProductType}</g:product_type>\n`;
        xml += `      <g:custom_label_0>${escapeXml(category)}</g:custom_label_0>\n`;
        if (groupCategory) {
          xml += `      <g:custom_label_1>${escapeXml(groupCategory)}</g:custom_label_1>\n`;
        }

        xml += `    </item>\n`;
      }
    }

    xml += `  </channel>\n</rss>`;

    return new NextResponse(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 's-maxage=3600, stale-while-revalidate',
      },
    });
  } catch (err: any) {
    console.error('Failed to generate Google Merchant Feed:', err);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
