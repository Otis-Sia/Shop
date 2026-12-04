export interface EffectivePriceInput {
  price?: number | string | null;
  salePrice?: number | string | null;
  saleStartDate?: string | Date | null;
  saleEndDate?: string | Date | null;
  discount?: number | string | null;
  variantPrice?: number | string | null;
  now?: Date;
}

export interface EffectivePriceResult {
  unitPrice: number;
  originalPrice: number;
  hasDiscount: boolean;
  savings: number;
  discountPercent: number;
}

function toPositiveFinite(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function isSaleActive(
  saleStartDate?: string | Date | null,
  saleEndDate?: string | Date | null,
  now: Date = new Date()
): boolean {
  const nowMs = now.getTime();
  if (saleStartDate) {
    const startMs = new Date(saleStartDate).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (saleEndDate) {
    const endMs = new Date(saleEndDate).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

/**
 * Single authoritative unit price resolver shared by storefront UI and checkout API.
 * Precedence:
 * 1. Variant price override (if valid & > 0), otherwise product base price.
 * 2. Active salePrice (if valid, > 0, strictly less than originalPrice, within sale window,
 *    and either no variant price override or variant price equals base price).
 * 3. Percentage discount (if > 0 and < 100 and no active salePrice applied).
 */
export function resolveEffectiveUnitPrice(input: EffectivePriceInput): EffectivePriceResult {
  const basePrice = toPositiveFinite(input.price) ?? 0;
  const variantPrice = toPositiveFinite(input.variantPrice);
  const originalPrice = variantPrice ?? basePrice;

  if (originalPrice <= 0) {
    return {
      unitPrice: 0,
      originalPrice: 0,
      hasDiscount: false,
      savings: 0,
      discountPercent: 0,
    };
  }

  const salePrice = toPositiveFinite(input.salePrice);
  const saleWindowActive = isSaleActive(input.saleStartDate, input.saleEndDate, input.now);
  const isCustomVariantPrice = variantPrice !== null && Math.abs(variantPrice - basePrice) > 0.001;

  if (salePrice !== null && salePrice < originalPrice && saleWindowActive && !isCustomVariantPrice) {
    const savings = Number((originalPrice - salePrice).toFixed(2));
    const discountPercent = Math.round((savings / originalPrice) * 100);
    return {
      unitPrice: Number(salePrice.toFixed(2)),
      originalPrice: Number(originalPrice.toFixed(2)),
      hasDiscount: true,
      savings,
      discountPercent,
    };
  }

  const discount = toPositiveFinite(input.discount);
  if (discount !== null && discount > 0 && discount < 100) {
    const unitPrice = Number((originalPrice * (1 - discount / 100)).toFixed(2));
    const savings = Number((originalPrice - unitPrice).toFixed(2));
    return {
      unitPrice,
      originalPrice: Number(originalPrice.toFixed(2)),
      hasDiscount: savings > 0,
      savings,
      discountPercent: Math.round(discount),
    };
  }

  return {
    unitPrice: Number(originalPrice.toFixed(2)),
    originalPrice: Number(originalPrice.toFixed(2)),
    hasDiscount: false,
    savings: 0,
    discountPercent: 0,
  };
}
