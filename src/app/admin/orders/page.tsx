"use client";
import { useToast } from '@/components/providers/ToastProvider';
import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/providers/AuthProvider";
import { Order } from "@/types/schema";
import { CURRENCY_CONFIG } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/date';

export default function MerchantOrders() {
  const { showToast } = useToast();
  const { firebaseUser, role, loading: authLoading } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<'approved' | 'pending'>('approved');

  const fetchOrders = useCallback(async (pFilter: 'approved' | 'pending') => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const token = await firebaseUser.getIdToken();
      const scope = role === 'admin' ? 'all' : 'merchant';
      const url = pFilter === 'pending'
        ? `/api/orders?filter=${scope}&payment_status=pending`
        : `/api/orders?filter=${scope}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setOrders(data.orders || []);
      }
    } catch (error) {
      console.error("Error fetching merchant orders:", error);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, role]);

  useEffect(() => {
    if (authLoading) return;
    fetchOrders(paymentFilter);
  }, [authLoading, fetchOrders, paymentFilter]);

  const handleUpdateOrderStatus = async (orderId: string, newStatus: string) => {
    try {
      if (!firebaseUser) return;
      const token = await firebaseUser.getIdToken();

      const res = await fetch('/api/orders', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ orderId, status: newStatus })
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to update status');
      }

      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: newStatus as any } : o));
      showToast('Order status updated successfully.', 'success');
    } catch (err) {
      console.error('Error updating order status:', err);
      showToast('Failed to update order status.', 'error');
    }
  };

  const toggleDetails = (orderId: string) => {
    if (expandedOrderId === orderId) {
      setExpandedOrderId(null);
    } else {
      setExpandedOrderId(orderId);
    }
  };

  if (loading) {
    return <div className="p-4 sm:p-8 font-bold animate-pulse">Loading orders...</div>;
  }

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <h1 className="font-headline-lg font-black text-2xl sm:text-4xl uppercase border-b-4 border-on-surface inline-block pb-2">
          My Orders
        </h1>
        <div className="flex items-center gap-2 border-2 border-on-surface p-1 bg-surface-container-low w-fit">
          <button
            onClick={() => setPaymentFilter('approved')}
            className={`px-4 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${
              paymentFilter === 'approved'
                ? 'bg-on-surface text-surface'
                : 'text-on-surface hover:bg-surface-dim'
            }`}
          >
            Confirmed Orders
          </button>
          <button
            onClick={() => setPaymentFilter('pending')}
            className={`px-4 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${
              paymentFilter === 'pending'
                ? 'bg-on-surface text-surface'
                : 'text-on-surface hover:bg-surface-dim'
            }`}
          >
            Payment Pending
          </button>
        </div>
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block bg-surface border-4 border-on-surface overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[600px]">
          <thead>
            <tr className="bg-on-surface text-surface uppercase font-bold text-sm">
              <th className="p-4 border-b-4 border-on-surface">Order ID</th>
              <th className="p-4 border-b-4 border-on-surface">Date</th>
              <th className="p-4 border-b-4 border-on-surface">Items</th>
              <th className="p-4 border-b-4 border-on-surface">Status</th>
              <th className="p-4 border-b-4 border-on-surface">Total</th>
              <th className="p-4 border-b-4 border-on-surface text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center font-bold">No orders found.</td>
              </tr>
            ) : (
              orders.map((order) => {
                const date = formatDate(order.createdAt);
                const isExpanded = expandedOrderId === order.id;

                return (
                  <React.Fragment key={order.id}>
                    <tr className="border-b border-on-surface hover:bg-surface-dim transition-colors">
                      <td className="p-4 font-mono text-sm">{order.id}</td>
                      <td className="p-4">{date}</td>
                      <td className="p-4">
                        <div className="flex flex-col gap-2 min-w-[240px] max-w-[340px]">
                          {order.items?.map((item: any, idx: number) => (
                            <div key={idx} className="flex items-start gap-2.5 bg-surface-container-low/40 p-1.5 border border-on-surface/20">
                              {item.imageUrl ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  className="w-10 h-10 object-cover border-2 border-on-surface shrink-0"
                                />
                              ) : (
                                <div
                                  className="w-10 h-10 bg-surface-dim border-2 border-on-surface flex items-center justify-center text-[9px] font-bold shrink-0 text-secondary"
                                >
                                  No Img
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-xs leading-tight truncate text-on-surface" title={item.name}>
                                  {item.name}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                                  {item.sku && (
                                    <span className="font-mono font-bold bg-surface-dim border border-on-surface/30 px-1 py-0.5 text-on-surface">
                                      SKU: {item.sku}
                                    </span>
                                  )}
                                  {item.supplierName && (
                                    <span className="font-bold bg-secondary-container text-on-surface px-1 py-0.5 border border-on-surface/30">
                                      {item.supplierName}
                                    </span>
                                  )}
                                  <span className="text-secondary font-bold">
                                    x{item.quantity}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="p-4">
                        <select 
                          value={order.status}
                          onChange={(e) => order.id && handleUpdateOrderStatus(order.id, e.target.value)}
                          className="text-[10px] px-2 py-1 font-black uppercase border-2 border-on-surface cursor-pointer outline-none bg-secondary-container text-on-surface"
                        >
                          <option value="pending">PENDING</option>
                          <option value="paid">PAID</option>
                          <option value="processing">PROCESSING</option>
                          <option value="shipped">SHIPPED</option>
                          <option value="delivered">DELIVERED</option>
                          <option value="cancelled">CANCELLED</option>
                        </select>
                      </td>
                      <td className="p-4 font-bold">{CURRENCY_CONFIG.symbol} {order.totalAmount.toFixed(2)}</td>
                      <td className="p-4 text-right">
                        <button 
                          onClick={() => order.id && toggleDetails(order.id)}
                          className="text-sm border-2 border-on-surface px-3 py-1 font-bold hover:bg-on-surface hover:text-surface transition-colors"
                        >
                          {isExpanded ? 'Hide Details' : 'View Details'}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-surface-dim border-b-4 border-on-surface">
                        <td colSpan={6} className="p-6">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            <div>
                              <h4 className="font-bold uppercase text-sm border-b-2 border-on-surface pb-1 mb-4">Customer Info</h4>
                              <p className="text-sm mb-1"><span className="font-bold">Name:</span> {order.contactInformation?.fullName || 'N/A'}</p>
                              <p className="text-sm mb-1"><span className="font-bold">Email:</span> {order.contactInformation?.email || 'N/A'}</p>
                              <p className="text-sm mb-4"><span className="font-bold">Phone:</span> {order.contactInformation?.phone || 'N/A'}</p>
                              
                              <h4 className="font-bold uppercase text-sm border-b-2 border-on-surface pb-1 mb-4">Shipping Address</h4>
                              <p className="text-sm mb-1">{order.shippingAddress?.street}</p>
                              <p className="text-sm mb-1">{order.shippingAddress?.city}, {order.shippingAddress?.zipCode}</p>
                              <p className="text-sm">{order.shippingAddress?.country}</p>
                            </div>
                            <div>
                              <h4 className="font-bold uppercase text-sm border-b-2 border-on-surface pb-1 mb-4">Order Items</h4>
                              <div className="space-y-4">
                                {order.items.map((item: any, idx: number) => (
                                  <div key={idx} className="flex justify-between items-start border-b border-on-surface pb-3 gap-4">
                                    <div className="flex gap-4 items-start">
                                      {item.imageUrl ? (
                                        <img src={item.imageUrl} alt={item.name} className="w-16 h-16 object-cover border-2 border-on-surface shrink-0" />
                                      ) : (
                                        <div className="w-16 h-16 bg-surface border-2 border-on-surface flex items-center justify-center text-[10px] font-bold shrink-0 text-secondary">
                                          No Img
                                        </div>
                                      )}
                                      <div>
                                        <p className="font-bold text-sm">{item.name}</p>
                                        <div className="text-[10px] font-black text-secondary uppercase tracking-widest mt-1 space-y-0.5">
                                          {item.sku && <p className="font-mono text-on-surface">SKU: {item.sku}</p>}
                                          {item.supplierName && <p className="text-on-surface">Supplier: {item.supplierName}</p>}
                                          {item.variantName && <p>Variant: {item.variantName}</p>}
                                          {(item.size || item.selectedSize) && <p>Size: {item.size || item.selectedSize}</p>}
                                          {(item.color || item.selectedColor) && <p>Color: {item.color || item.selectedColor}</p>}
                                        </div>
                                        <p className="text-xs text-secondary mt-1 font-bold">Qty: {item.quantity}</p>
                                      </div>
                                    </div>
                                    <p className="font-bold text-sm shrink-0">{CURRENCY_CONFIG.symbol} {(item.price * item.quantity).toFixed(2)}</p>
                                  </div>
                                ))}
                                <div className="flex justify-between items-center pt-2">
                                  <p className="font-black uppercase text-sm">Order Total</p>
                                  <p className="font-black text-lg">{CURRENCY_CONFIG.symbol} {order.totalAmount.toFixed(2)}</p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card List View */}
      <div className="md:hidden space-y-4">
        {orders.length === 0 ? (
          <div className="bg-surface border-4 border-on-surface p-8 text-center font-bold">No orders found.</div>
        ) : (
          orders.map((order) => {
            const date = formatDate(order.createdAt);
            const isExpanded = expandedOrderId === order.id;

            return (
              <div key={order.id} className="bg-surface border-4 border-on-surface p-4 shadow-[4px_4px_0px_0px_var(--color-on-surface)] flex flex-col gap-3">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[9px] font-black text-secondary uppercase tracking-widest block mb-0.5">Order ID</span>
                    <span className="font-mono text-xs font-bold break-all max-w-[150px] block">{order.id}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] font-black text-secondary uppercase tracking-widest block mb-0.5">Date</span>
                    <span className="text-xs font-bold block">{date}</span>
                  </div>
                </div>

                <div className="py-1">
                  <div className="flex flex-col gap-2">
                    {order.items?.map((item: any, idx: number) => (
                      <div key={idx} className="flex items-start gap-2.5 bg-surface-container-low/40 p-1.5 border border-on-surface/20">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-10 h-10 object-cover border-2 border-on-surface shrink-0"
                          />
                        ) : (
                          <div
                            className="w-10 h-10 bg-surface-dim border-2 border-on-surface flex items-center justify-center text-[9px] font-bold shrink-0 text-secondary"
                          >
                            No Img
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-xs leading-tight truncate text-on-surface" title={item.name}>
                            {item.name}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[9px]">
                            {item.sku && (
                              <span className="font-mono font-bold bg-surface-dim border border-on-surface/30 px-1 py-0.5 text-on-surface">
                                SKU: {item.sku}
                              </span>
                            )}
                            {item.supplierName && (
                              <span className="font-bold bg-secondary-container text-on-surface px-1 py-0.5 border border-on-surface/30">
                                {item.supplierName}
                              </span>
                            )}
                            <span className="text-secondary font-bold">
                              x{item.quantity}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-between items-center py-2 border-y-2 border-surface-container">
                  <div>
                    <span className="text-[9px] font-black text-secondary uppercase tracking-widest block mb-1">Status</span>
                    <select 
                      value={order.status}
                      onChange={(e) => order.id && handleUpdateOrderStatus(order.id, e.target.value)}
                      className="text-[10px] px-2 py-1 font-black uppercase border-2 border-on-surface cursor-pointer outline-none bg-secondary-container text-on-surface"
                    >
                      <option value="pending">PENDING</option>
                      <option value="paid">PAID</option>
                      <option value="processing">PROCESSING</option>
                      <option value="shipped">SHIPPED</option>
                      <option value="delivered">DELIVERED</option>
                      <option value="cancelled">CANCELLED</option>
                    </select>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] font-black text-secondary uppercase tracking-widest block mb-0.5">Total</span>
                    <span className="text-sm font-black">{CURRENCY_CONFIG.symbol} {order.totalAmount.toFixed(2)}</span>
                  </div>
                </div>

                <div>
                  <button 
                    onClick={() => order.id && toggleDetails(order.id)}
                    className="w-full text-center text-xs border-2 border-on-surface py-2 font-bold hover:bg-on-surface hover:text-surface transition-colors"
                  >
                    {isExpanded ? 'Hide Details' : 'View Details'}
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-2 pt-4 border-t-4 border-on-surface bg-surface-dim -mx-4 -mb-4 p-4 space-y-6">
                    <div>
                      <h4 className="font-bold uppercase text-xs border-b-2 border-on-surface pb-1 mb-3">Customer Info</h4>
                      <p className="text-xs mb-1"><span className="font-bold">Name:</span> {order.contactInformation?.fullName || 'N/A'}</p>
                      <p className="text-xs mb-1"><span className="font-bold">Email:</span> {order.contactInformation?.email || 'N/A'}</p>
                      <p className="text-xs"><span className="font-bold">Phone:</span> {order.contactInformation?.phone || 'N/A'}</p>
                    </div>

                    <div>
                      <h4 className="font-bold uppercase text-xs border-b-2 border-on-surface pb-1 mb-3">Shipping Address</h4>
                      <p className="text-xs mb-1">{order.shippingAddress?.street}</p>
                      <p className="text-xs mb-1">{order.shippingAddress?.city}, {order.shippingAddress?.zipCode}</p>
                      <p className="text-xs">{order.shippingAddress?.country}</p>
                    </div>

                    <div>
                      <h4 className="font-bold uppercase text-xs border-b-2 border-on-surface pb-1 mb-3">Order Items</h4>
                      <div className="space-y-4">
                        {order.items.map((item: any, idx: number) => (
                          <div key={idx} className="flex justify-between items-start border-b border-on-surface/30 pb-3 gap-3">
                            <div className="flex gap-3 items-start">
                              {item.imageUrl ? (
                                <img src={item.imageUrl} alt={item.name} className="w-12 h-12 object-cover border border-on-surface shrink-0" />
                              ) : (
                                <div className="w-12 h-12 bg-surface border border-on-surface flex items-center justify-center text-[9px] font-bold shrink-0 text-secondary">
                                  No Img
                                </div>
                              )}
                              <div>
                                <p className="font-bold text-xs leading-snug">{item.name}</p>
                                <div className="text-[9px] font-black text-secondary uppercase tracking-widest mt-1 space-y-0.5">
                                  {item.sku && <p className="font-mono text-on-surface">SKU: {item.sku}</p>}
                                  {item.supplierName && <p className="text-on-surface">Supplier: {item.supplierName}</p>}
                                  {item.variantName && <p>Variant: {item.variantName}</p>}
                                  {(item.size || item.selectedSize) && <p>Size: {item.size || item.selectedSize}</p>}
                                  {(item.color || item.selectedColor) && <p>Color: {item.color || item.selectedColor}</p>}
                                </div>
                                <p className="text-[10px] text-secondary mt-1 font-bold">Qty: {item.quantity}</p>
                              </div>
                            </div>
                            <p className="font-bold text-xs shrink-0">{CURRENCY_CONFIG.symbol} {(item.price * item.quantity).toFixed(2)}</p>
                          </div>
                        ))}
                        <div className="flex justify-between items-center pt-2">
                          <p className="font-black uppercase text-xs">Order Total</p>
                          <p className="font-black text-sm">{CURRENCY_CONFIG.symbol} {order.totalAmount.toFixed(2)}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
