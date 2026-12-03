import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getProduct } from '@/lib/api/products';
import ProductDetailClient from './ProductDetailClient';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const product = await getProduct(id);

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
  const canonicalUrl = `https://juj4.cepine.com/products/${id}`;
  const imageUrl = product.image_url || 'https://juj4.cepine.com/Logo.svg';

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
  const product = await getProduct(id);

  if (!product) {
    notFound();
  }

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
      url: `https://juj4.cepine.com/products/${id}`,
      priceCurrency: product.currency || 'KES',
      price: product.price,
      availability:
        product.stock !== undefined && product.stock !== null && Number(product.stock) > 0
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
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <ProductDetailClient initialProduct={product} productId={id} />
    </>
  );
}
