import { Metadata } from 'next';
import { getServerProducts } from '@/lib/server/products';
import { STORE_CONFIG } from '@/lib/config/store';
import ProductsClient from './ProductsClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `All Products | ${STORE_CONFIG.name}`,
  description: `Browse the full catalog of premium products at ${STORE_CONFIG.name}. Find the best deals on electronics, fashion, home goods, and more.`,
  alternates: {
    canonical: 'https://juj4.cepine.com/products',
  },
};

export default async function ProductsPage() {
  const initialProducts = await getServerProducts();

  return <ProductsClient initialProducts={initialProducts} />;
}
