"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import Link from "next/link";
import { Package, ShoppingCart, LayoutDashboard, Settings, Users, BarChart3 } from "lucide-react";

export default function MerchantLayout({ children }: { children: React.ReactNode }) {
  const { firebaseUser, role, loading } = useAuth();
  const router = useRouter();

  const isMerchant = role === "merchant" || role === "admin";

  useEffect(() => {
    if (loading) return;

    if (!firebaseUser) {
      router.push("/login?redirect=/admin");
    } else if (!isMerchant) {
      router.push("/");
    }
  }, [loading, firebaseUser, isMerchant, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-on-surface/20 border-t-primary-container rounded-full animate-spin mx-auto mb-6"></div>
          <h2 className="font-headline-md font-black uppercase text-on-surface tracking-widest text-xl">
            Verifying Merchant Access...
          </h2>
        </div>
      </div>
    );
  }

  if (!isMerchant) {
    return null;
  }

  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-surface">
      {/* Sidebar Navigation for Merchant */}
      <aside className="w-full md:w-64 bg-on-surface text-surface dark:bg-surface-container-low dark:text-on-surface flex flex-col border-b md:border-b-0 md:border-r border-outline/20 shrink-0 transition-colors">
        <div className="p-4 md:p-6 mb-2 transition-colors">
          <h2 className="font-headline-md font-black text-xl md:text-2xl tracking-tight text-primary-container">
            MERCHANT HUB
          </h2>
        </div>
        <nav className="p-2 md:p-4 flex flex-row md:flex-col overflow-x-auto md:space-y-4 font-body-lg font-bold hide-scrollbar">
          <Link href="/admin" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <LayoutDashboard size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">Dashboard</span>
          </Link>
          <Link href="/admin/products" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <Package size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">My Products</span>
          </Link>
          <Link href="/admin/orders" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <ShoppingCart size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">My Orders</span>
          </Link>
          <Link href="/admin/analytics" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <BarChart3 size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">Analytics</span>
          </Link>
          <Link href="/admin/suppliers" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <Users size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">Suppliers</span>
          </Link>
          <Link href="/admin/settings" className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container rounded-lg transition-colors rounded-none shrink-0">
            <Settings size={20} className="md:w-6 md:h-6" />
            <span className="text-sm md:text-base">Settings</span>
          </Link>
        </nav>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 overflow-auto">
        {children}
      </main>
    </div>
  );
}
