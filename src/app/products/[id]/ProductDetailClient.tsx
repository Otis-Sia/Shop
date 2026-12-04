'use client';

import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { addToCart } from '@/lib/api/cart';
import { useAuth } from '@/components/providers/AuthProvider';
import { canAddToCartRole } from '@/lib/access';
import { addToWishlist, removeFromWishlist, isInWishlist } from '@/lib/api/wishlist';
import { Product } from '@/lib/data/products-data';
import { trackProductView, trackAddToCart, trackAddToWishlist } from '@/lib/api/analytics';
import { resolveEffectiveUnitPrice } from '@/lib/pricing/resolve-price';
import Icon from '@/components/Icon';
import ProductReviews from '@/components/shop/ProductReviews';
import ProductRatingBadge from '@/components/shop/ProductRatingBadge';
import './detail.css';

const mapColorToCss = (name: string): string => {
  const lower = name.toLowerCase();
  if (lower.includes('black')) return '#1a1c1c';
  if (lower.includes('white')) return '#ffffff';
  if (lower.includes('red')) return '#ff6b00';
  if (lower.includes('blue')) return '#00658f';
  if (lower.includes('green')) return '#ffdcc3';
  if (lower.includes('orange')) return '#ff8c00';
  if (lower.includes('gray') || lower.includes('grey') || lower.includes('silver')) return '#c6c6c6';
  return '#ff8c00';
};

interface ProductDetailClientProps {
  initialProduct: Product;
  productId: string;
}

export default function ProductDetailClient({ initialProduct, productId }: ProductDetailClientProps) {
  const [product] = useState<Product>(initialProduct);
  const { role: userRole } = useAuth();
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [selectedVariantIndex, setSelectedVariantIndex] = useState<number | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [cartStatus, setCartStatus] = useState<'idle' | 'adding' | 'added' | 'error'>('idle');
  const [activeImage, setActiveImage] = useState<string | null>(
    initialProduct.image_url ||
      initialProduct.additional_images?.[0] ||
      initialProduct.variants?.find((v: any) => v?.imageUrl)?.imageUrl ||
      null
  );
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [wishlistLoading, setWishlistLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const lastTrackedProductId = useRef<string | null>(null);

  useEffect(() => {
    // Check initial wishlist status
    isInWishlist(productId)
      .then(setIsWishlisted)
      .catch(() => {});

    // Track product view once
    if (lastTrackedProductId.current !== productId) {
      lastTrackedProductId.current = productId;
      trackProductView(productId);
    }
  }, [productId]);

  // Gallery items assembly (always includes primary image first)
  const galleryItems = [
    ...(product.image_url ? [{ src: product.image_url, label: 'Main Image' }] : []),
    ...(product.additional_images?.map((img, i) => ({ src: img, label: `Angle ${i + 1}` })) || []),
    ...(product.variants?.filter((v: any) => v?.imageUrl).map((v: any, i: number) => ({ src: v.imageUrl, label: v.name || `Variant ${i + 1}` })) || [])
  ].filter((item, idx, self) => item.src && self.findIndex(t => t.src === item.src) === idx);

  const hasColorOptions = Boolean(product.colors && product.colors.length > 0);
  const hasSizeOptions = Boolean(product.sizes && product.sizes.length > 0);
  const hasVariantsList = Boolean(product.hasVariants && product.variants && product.variants.length > 0);
  const showDirectVariantPicker =
    hasVariantsList &&
    (!hasColorOptions && !hasSizeOptions ||
      product.variants!.some((v: any) => !v.color && !v.size));

  // Variant matching for color-only, size-only, and color+size combinations
  useEffect(() => {
    if (!product.variants || product.variants.length === 0) return;

    const readyColor = !hasColorOptions || Boolean(selectedColor);
    const readySize = !hasSizeOptions || Boolean(selectedSize);
    if ((hasColorOptions || hasSizeOptions) && readyColor && readySize) {
      const idx = product.variants.findIndex((v: any) => {
        const matchSize = selectedSize ? v.size === selectedSize : true;
        const matchColor = selectedColor ? v.color === selectedColor : true;
        return matchSize && matchColor;
      });
      if (idx !== -1) {
        setSelectedVariantIndex(idx);
        if (product.variants[idx].imageUrl) {
          setActiveImage(product.variants[idx].imageUrl);
        }
      }
    }
  }, [selectedColor, selectedSize, product.variants, hasColorOptions, hasSizeOptions]);

  const selectedVariant =
    selectedVariantIndex !== null && product.variants?.[selectedVariantIndex]
      ? product.variants[selectedVariantIndex]
      : null;

  // Authoritative pricing calculations matching catalog, cart, and checkout API
  const priceInfo = resolveEffectiveUnitPrice({
    price: product.price,
    salePrice: product.salePrice,
    saleStartDate: product.saleStartDate,
    saleEndDate: product.saleEndDate,
    discount: product.discount,
    variantPrice: selectedVariant?.price,
  });

  const activePrice = priceInfo.originalPrice;
  const finalPrice = priceInfo.unitPrice;
  const hasDiscount = priceInfo.hasDiscount;
  const exactSavings = priceInfo.savings;
  const discountPercent = priceInfo.discountPercent;

  // Authoritative stock availability
  const isTracked = product.trackInventory !== false;
  const allowBackorders = Boolean(product.allowBackorders);
  const availableStock = selectedVariant
    ? (selectedVariant.stock !== undefined && selectedVariant.stock !== null ? Number(selectedVariant.stock) : null)
    : (product.stock !== undefined && product.stock !== null ? Number(product.stock) : null);
  const isOutOfStock = isTracked && !allowBackorders && availableStock !== null && availableStock <= 0;
  const maxOrderQty =
    isTracked && !allowBackorders && availableStock !== null && availableStock > 0
      ? availableStock
      : 999;

  const handleAddToCart = async () => {
    setValidationError(null);

    if (isOutOfStock) {
      setValidationError('This item is currently out of stock.');
      return;
    }

    // Validation for color
    if (hasColorOptions && !selectedColor) {
      setValidationError('Please select a color before adding to cart.');
      return;
    }

    // Validation for size
    if (hasSizeOptions && !selectedSize) {
      setValidationError('Please select a size before adding to cart.');
      return;
    }

    // Validation for variants
    if (hasVariantsList && selectedVariantIndex === null) {
      setValidationError('Please select a product option before adding to cart.');
      return;
    }

    const clampedQty = Math.min(quantity, maxOrderQty);
    setCartStatus('adding');
    try {
      await addToCart(
        product.id,
        clampedQty,
        selectedColor || selectedVariant?.color || undefined,
        selectedSize || selectedVariant?.size || undefined,
        selectedVariantIndex !== null ? selectedVariantIndex : undefined
      );
      setCartStatus('added');
      trackAddToCart(product.id, clampedQty);
      setTimeout(() => setCartStatus('idle'), 2500);
    } catch (err) {
      console.error('Error adding to cart:', err);
      setCartStatus('error');
      setTimeout(() => setCartStatus('idle'), 3000);
    }
  };

  const handleToggleWishlist = async () => {
    if (wishlistLoading) return;
    setWishlistLoading(true);
    try {
      if (isWishlisted) {
        await removeFromWishlist(product.id);
        setIsWishlisted(false);
      } else {
        await addToWishlist(product.id);
        setIsWishlisted(true);
        trackAddToWishlist(product.id);
      }
    } catch (err) {
      console.error('Error toggling wishlist:', err);
    } finally {
      setWishlistLoading(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 md:px-16 py-8 md:py-12 bg-background text-on-surface">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-bold text-secondary uppercase tracking-wider mb-8">
        <Link href="/" className="hover:text-on-surface">Home</Link>
        <span>/</span>
        <Link href="/products" className="hover:text-on-surface">Shop</Link>
        <span>/</span>
        <span className="text-on-surface truncate max-w-[200px]">{product.name}</span>
      </nav>

      {/* Main Details Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
        {/* Left Column: Picture Gallery */}
        <div className="lg:col-span-6 space-y-4">
          <div className="relative bg-surface-container-low border-4 border-on-surface shadow-[6px_6px_0px_0px_var(--color-on-surface)] overflow-hidden flex items-center justify-center min-h-[350px] aspect-square">
            {activeImage || product.image_url ? (
              <Image
                src={activeImage || product.image_url || ''}
                alt={product.name}
                fill
                priority
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-contain p-4"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-secondary font-bold">
                No Image Available
              </div>
            )}
            {product.tags && product.tags.length > 0 && (
              <div className="absolute top-4 left-4 flex flex-wrap gap-2 z-10">
                {product.tags.map((tag) => (
                  <span key={tag} className="bg-primary-container text-on-primary-container text-[9px] font-black uppercase px-2 py-0.5 border border-on-surface shadow-sm">
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {hasDiscount && (
              <span className="absolute top-4 right-4 bg-red-50 text-error border-2 border-error text-[10px] font-black uppercase px-2.5 py-1 z-10">
                Ksh {exactSavings.toFixed(0)} OFF
              </span>
            )}
          </div>

          {/* Additional Images Roll */}
          {galleryItems.length > 1 && (
            <div className="flex gap-3 overflow-x-auto no-scrollbar py-2">
              {galleryItems.map((item, idx) => (
                <button
                  key={`${item.src}-${idx}`}
                  type="button"
                  onClick={() => setActiveImage(item.src)}
                  aria-label={`View ${item.label}`}
                  className={`relative w-16 h-20 md:w-20 md:h-24 bg-surface-container-low border-2 overflow-hidden flex-shrink-0 active:scale-95 transition-all ${
                    activeImage === item.src ? 'border-primary-container ring-2 ring-primary-container' : 'border-on-surface'
                  }`}
                >
                  <Image
                    src={item.src}
                    alt={item.label}
                    fill
                    sizes="80px"
                    className="object-contain"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Specifications & Configuration */}
        <div className="lg:col-span-6 space-y-8 bg-surface border-2 border-on-surface p-6 md:p-8 shadow-[4px_4px_0px_0px_var(--color-on-surface)]">
          {/* Header */}
          <div className="border-b-2 border-surface-container pb-4 space-y-2">
            <span className="bg-surface-container text-on-surface border border-on-surface text-[9px] font-black uppercase px-2 py-0.5 tracking-wider">
              {product.category || 'General'}
            </span>
            <h1 className="font-headline-md text-2xl md:text-3xl font-black uppercase tracking-tight text-on-surface">
              {product.name}
            </h1>
            <div className="flex items-center gap-4 pt-1">
              <ProductRatingBadge 
                productId={product.id} 
                initialStats={(product as any).reviewStats} 
              />
              <span className="text-xs text-secondary font-semibold">
                SKU: {selectedVariant?.sku || product.sku || 'N/A'}
              </span>
              {isOutOfStock ? (
                <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-error-container text-error border border-error">
                  Out of Stock
                </span>
              ) : isTracked && availableStock !== null && availableStock <= 5 ? (
                <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-700">
                  Only {availableStock} left
                </span>
              ) : null}
            </div>
          </div>

          {/* Pricing & Savings */}
          <div className="flex items-baseline flex-wrap gap-4">
            <span className="font-headline-md text-3xl md:text-4xl font-black text-on-surface">
              Ksh {finalPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            {hasDiscount && (
              <span className="text-lg text-secondary line-through font-bold">
                Ksh {activePrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            )}
            {hasDiscount && discountPercent > 0 && (
              <span className="bg-primary-container text-on-primary-container font-extrabold text-xs px-2 py-0.5 border border-on-surface">
                Save {discountPercent}%
              </span>
            )}
          </div>

          {/* Short Description */}
          {product.shortDescription && (
            <p className="font-body-md text-sm text-secondary leading-relaxed">
              {product.shortDescription}
            </p>
          )}

          {/* Color Selection */}
          {product.colors && product.colors.length > 0 && (
            <div className="space-y-3">
              <span className="font-headline-md text-xs font-black uppercase tracking-wider text-on-surface block">
                Select Color: <span className="text-primary-container font-normal">{selectedColor || 'None'}</span>
              </span>
              <div className="flex flex-wrap gap-2">
                {product.colors.map((color) => {
                  const cssColor = mapColorToCss(color);
                  const isSelected = selectedColor === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setSelectedColor(color)}
                      aria-label={`Select color ${color}`}
                      className={`px-3 py-1.5 border-2 text-xs font-bold uppercase transition-all flex items-center gap-2 ${
                        isSelected
                          ? 'border-primary-container bg-primary-container text-on-primary-container shadow-[2px_2px_0px_0px_var(--color-on-surface)]'
                          : 'border-on-surface bg-surface text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-on-surface"
                        style={{ backgroundColor: cssColor }}
                      />
                      {color}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Size Selection */}
          {product.sizes && product.sizes.length > 0 && (
            <div className="space-y-3">
              <span className="font-headline-md text-xs font-black uppercase tracking-wider text-on-surface block">
                Select Size: <span className="text-primary-container font-normal">{selectedSize || 'None'}</span>
              </span>
              <div className="flex flex-wrap gap-2">
                {product.sizes.map((size) => {
                  const isSelected = selectedSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setSelectedSize(size)}
                      aria-label={`Select size ${size}`}
                      className={`px-4 py-2 border-2 text-xs font-bold uppercase transition-all ${
                        isSelected
                          ? 'border-primary-container bg-primary-container text-on-primary-container shadow-[2px_2px_0px_0px_var(--color-on-surface)]'
                          : 'border-on-surface bg-surface text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct Variant Selection (for variants without color/size axes) */}
          {showDirectVariantPicker && product.variants && (
            <div className="space-y-3">
              <span className="font-headline-md text-xs font-black uppercase tracking-wider text-on-surface block">
                Select Option:{' '}
                <span className="text-primary-container font-normal">
                  {selectedVariant?.name || 'Choose an option'}
                </span>
              </span>
              <div className="flex flex-wrap gap-2">
                {product.variants.map((variant, idx) => {
                  const isSelected = selectedVariantIndex === idx;
                  const label =
                    variant.name ||
                    [variant.color, variant.size].filter(Boolean).join(' / ') ||
                    `Option ${idx + 1}`;
                  return (
                    <button
                      key={variant.id || idx}
                      type="button"
                      onClick={() => {
                        setSelectedVariantIndex(idx);
                        if (variant.color) setSelectedColor(variant.color);
                        if (variant.size) setSelectedSize(variant.size);
                        if (variant.imageUrl) setActiveImage(variant.imageUrl);
                      }}
                      className={`px-4 py-2 border-2 text-xs font-bold uppercase transition-all ${
                        isSelected
                          ? 'border-primary-container bg-primary-container text-on-primary-container shadow-[2px_2px_0px_0px_var(--color-on-surface)]'
                          : 'border-on-surface bg-surface text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Validation Error Banner */}
          {validationError && (
            <div className="p-3 bg-error-container border-2 border-error text-on-error-container font-bold text-xs">
              {validationError}
            </div>
          )}

          {/* Add to Cart & Wishlist Actions */}
          <div className="space-y-4 pt-4 border-t-2 border-surface-container">
            {canAddToCartRole(userRole) ? (
              <div className="flex flex-col sm:flex-row gap-4">
                {/* Quantity Controls */}
                <div className="flex items-center border-2 border-on-surface h-12 bg-surface">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    disabled={isOutOfStock}
                    aria-label="Decrease quantity"
                    className="w-12 h-full flex items-center justify-center font-black hover:bg-surface-container active:scale-95 disabled:opacity-40"
                  >
                    -
                  </button>
                  <span className="w-12 text-center font-bold text-sm">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(maxOrderQty, q + 1))}
                    disabled={isOutOfStock || quantity >= maxOrderQty}
                    aria-label="Increase quantity"
                    className="w-12 h-full flex items-center justify-center font-black hover:bg-surface-container active:scale-95 disabled:opacity-40"
                  >
                    +
                  </button>
                </div>

                {/* Add to Cart Button */}
                <button
                  type="button"
                  onClick={handleAddToCart}
                  disabled={cartStatus === 'adding' || isOutOfStock}
                  className={`flex-1 h-12 border-2 border-on-surface font-headline-md font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                    cartStatus === 'added'
                      ? 'bg-green-600 text-white'
                      : 'bg-primary-container text-on-primary-container hover:bg-amber-500'
                  }`}
                >
                  <Icon name={cartStatus === 'added' ? 'check_circle' : 'shopping_cart'} className="text-base" />
                  {isOutOfStock
                    ? 'Out of Stock'
                    : cartStatus === 'adding'
                      ? 'Adding to Cart...'
                      : cartStatus === 'added'
                        ? 'Added to Cart!'
                        : 'Add to Cart'}
                </button>

                {/* Wishlist Button */}
                <button
                  type="button"
                  onClick={handleToggleWishlist}
                  disabled={wishlistLoading}
                  aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
                  className={`w-12 h-12 border-2 border-on-surface flex items-center justify-center shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] transition-all ${
                    isWishlisted ? 'bg-red-50 text-error' : 'bg-surface text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <Icon name={isWishlisted ? 'favorite' : 'favorite_border'} className="text-xl" />
                </button>
              </div>
            ) : (
              <div className="p-3 bg-surface-container border border-outline text-xs text-secondary font-bold text-center">
                Ordering is available for customer accounts.
              </div>
            )}
          </div>

          {/* Key Value Attributes */}
          {product.features && product.features.length > 0 && (
            <div className="pt-4 border-t-2 border-surface-container space-y-2">
              <span className="font-headline-md text-xs font-black uppercase tracking-wider text-on-surface block">
                Features & Highlights
              </span>
              <ul className="space-y-1 text-xs text-secondary">
                {product.features.map((f, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="text-primary-container font-black">•</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* Product Detailed Description */}
      {product.description && (
        <section className="mt-16 bg-surface border-2 border-on-surface p-8 md:p-12 shadow-[4px_4px_0px_0px_var(--color-on-surface)]">
          <h2 className="font-headline-md text-xl md:text-2xl font-black uppercase tracking-tight text-on-surface mb-6 border-b-2 border-on-surface pb-3">
            Product Description
          </h2>
          <div className="prose dark:prose-invert max-w-none text-sm text-secondary leading-relaxed whitespace-pre-line font-medium">
            {product.description}
          </div>
        </section>
      )}

      {/* Customer Reviews Section */}
      <section className="mt-12">
        <ProductReviews productId={productId} />
      </section>
    </div>
  );
}
