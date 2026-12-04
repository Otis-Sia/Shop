import { getServiceSupabase } from '@/lib/supabase/server';

interface OrderItemLike {
  productId?: string | number;
  variantId?: string | null;
  quantity?: number;
}

/**
 * Deducts inventory for a list of newly-paid orders.
 * Callers MUST guard their order update query with `.neq('payment_status', 'completed')`
 * so this helper is only invoked once per order transition to paid/completed.
 */
export async function deductStockForPaidOrders(
  orders: Array<{ items?: unknown; user_id?: string }>,
  timestamp: string = new Date().toISOString()
): Promise<void> {
  if (!orders || orders.length === 0) return;

  const supabase = getServiceSupabase();

  for (const ord of orders) {
    try {
      const orderItems: OrderItemLike[] =
        typeof ord.items === 'string'
          ? JSON.parse(ord.items)
          : Array.isArray(ord.items)
            ? ord.items
            : [];

      for (const item of orderItems) {
        const qty = Number(item.quantity || 0);
        if (!item.productId || !Number.isFinite(qty) || qty <= 0) continue;

        const productId = String(item.productId);
        const { data: prod } = await supabase
          .from('products')
          .select('id, stock, stock_quantity, track_inventory')
          .eq('id', productId)
          .maybeSingle();

        if (!prod || prod.track_inventory === false) continue;

        // Deduct variant stock if applicable
        if (item.variantId) {
          const { data: variant } = await supabase
            .from('product_variants')
            .select('id, stock')
            .eq('id', String(item.variantId))
            .maybeSingle();

          if (variant && variant.stock !== null && variant.stock !== undefined) {
            const newVariantStock = Math.max(0, Number(variant.stock) - qty);
            await supabase
              .from('product_variants')
              .update({ stock: newVariantStock, updated_at: timestamp })
              .eq('id', variant.id);
          }
        }

        // Deduct product-level stock and keep stock + stock_quantity in sync
        const currentStock =
          prod.stock !== null && prod.stock !== undefined
            ? Number(prod.stock)
            : prod.stock_quantity !== null && prod.stock_quantity !== undefined
              ? Number(prod.stock_quantity)
              : null;

        if (currentStock !== null) {
          const newStock = Math.max(0, currentStock - qty);
          await supabase
            .from('products')
            .update({
              stock: newStock,
              stock_quantity: newStock,
              updated_at: timestamp,
            })
            .eq('id', prod.id);
        }
      }

      // Clear customer cart once payment is confirmed
      if (ord.user_id) {
        await supabase.from('user_cart_items').delete().eq('user_id', ord.user_id);
      }
    } catch (stockErr) {
      console.error('Failed to deduct stock for paid order:', stockErr);
    }
  }
}
