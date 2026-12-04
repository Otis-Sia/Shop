"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import { logout } from "@/lib/api/auth";
import Link from "next/link";
import { Package, ShoppingCart, LayoutDashboard, Settings, Users, BarChart3, ExternalLink, LogOut } from "lucide-react";

const NAV_ITEMS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/products", label: "Products", icon: Package, exact: false },
  { href: "/admin/orders", label: "Orders", icon: ShoppingCart, exact: false },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3, exact: false },
  { href: "/admin/suppliers", label: "Suppliers", icon: Users, exact: false },
  { href: "/admin/settings", label: "Settings", icon: Settings, exact: false },
];

export default function MerchantLayout({ children }: { children: React.ReactNode }) {
  const { firebaseUser, role, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const isMerchant = role === "merchant" || role === "admin";

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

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
        <nav className="p-2 md:p-4 flex flex-row md:flex-col overflow-x-auto md:space-y-2 font-body-lg font-bold hide-scrollbar flex-1">
          {NAV_ITEMS.map(({ href, label, icon: NavIcon, exact }) => {
            const isActive = exact ? pathname === href : pathname?.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={isActive ? "page" : undefined}
                className={`flex items-center gap-2 md:gap-3 p-3 transition-colors rounded-none shrink-0 ${
                  isActive
                    ? "bg-primary-container text-on-primary-container font-black"
                    : "hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container"
                }`}
              >
                <NavIcon size={20} className="md:w-6 md:h-6 shrink-0" />
                <span className="text-sm md:text-base">{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-2 md:p-4 border-t border-surface/15 dark:border-outline/20 flex md:flex-col gap-2">
          <Link
            href="/"
            className="flex items-center gap-2 md:gap-3 p-3 hover:bg-surface hover:text-on-surface dark:hover:bg-surface-container-high dark:hover:text-primary-container transition-colors rounded-none text-sm font-bold"
          >
            <ExternalLink size={18} className="shrink-0" />
            <span>View Store</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-2 md:gap-3 p-3 text-left hover:bg-error hover:text-white transition-colors rounded-none text-sm font-bold"
          >
            <LogOut size={18} className="shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 overflow-auto">
        {children}
      </div>
    </div>
  );
}
