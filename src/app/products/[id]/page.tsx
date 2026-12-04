import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getServerProduct } from '@/lib/server/products';
import { resolveEffectiveUnitPrice } from '@/lib/pricing/resolve-price';
import ProductDetailClient from './ProductDetailClient';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const product = await getServerProduct(id);

  if (!product) {
    return {
      title: 'Product Not Found | JUJ4',
      description: 'The requested product could not be found.',
    };
  }

  const title = `${product.name} | JUJ4`;
  const description =
    product.shortDescription ||
    (product.description ? product.description.slice(0, 160) : 'Premium product available on JUJ4.');
  const canonicalUrl = `https://juj4.cepine.com/products/${encodeURIComponent(id)}`;
  const imageUrl =
    product.image_url || product.additional_images?.[0] || 'https://juj4.cepine.com/Logo.svg';

  return {
    title,
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: 'JUJ4',
      images: [
        {
          url: imageUrl,
          width: 800,
          height: 800,
          alt: product.name,
        },
      ],
      locale: 'en_US',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [imageUrl],
    },
  };
}

export default async function ProductDetailPage({ params }: PageProps) {
  const { id } = await params;
  const product = await getServerProduct(id);

  if (!product) {
    notFound();
  }

  const priceInfo = resolveEffectiveUnitPrice({
    price: product.price,
    salePrice: product.salePrice,
    saleStartDate: product.saleStartDate,
    saleEndDate: product.saleEndDate,
    discount: product.discount,
  });

  const isInStock =
    product.trackInventory === false ||
    Boolean(product.allowBackorders) ||
    product.stock === undefined ||
    product.stock === null ||
    Number(product.stock) > 0;

  // Schema.org JSON-LD Structured Data
  const jsonLd = {
    '@context': 'https://schema.org/',
    '@type': 'Product',
    name: product.name,
    image: product.image_url ? [product.image_url] : [],
    description: product.description || product.shortDescription || product.name,
    sku: product.sku || String(product.id),
    offers: {
      '@type': 'Offer',
      url: `https://juj4.cepine.com/products/${encodeURIComponent(id)}`,
      priceCurrency: product.currency || 'KES',
      price: priceInfo.unitPrice,
      availability: isInStock
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
      seller: {
        '@type': 'Organization',
        name: product.merchantName || 'JUJ4',
      },
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
        }}
      />
      <ProductDetailClient initialProduct={product} productId={id} />
    </>
  );
}
