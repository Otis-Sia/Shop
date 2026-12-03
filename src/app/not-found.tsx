import Link from 'next/link';
import Icon from '@/components/Icon';

export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center bg-background text-on-surface">
      <div className="max-w-md w-full bg-surface border-4 border-on-surface p-8 md:p-12 shadow-[8px_8px_0px_0px_var(--color-on-surface)] space-y-6">
        <span className="font-headline-md text-6xl font-black text-primary-container block">
          404
        </span>
        <h1 className="font-headline-md text-2xl font-black uppercase tracking-tight">
          Page Not Found
        </h1>
        <p className="font-body-md text-sm text-secondary leading-relaxed">
          The page or product you are looking for does not exist or may have been moved.
        </p>
        <div className="pt-4">
          <Link
            href="/products"
            className="inline-block py-3 px-8 bg-primary-container text-on-primary-container border-2 border-on-surface font-headline-md font-bold text-xs uppercase tracking-wider shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] transition-all hover:bg-amber-500"
          >
            Explore Catalog
          </Link>
        </div>
      </div>
    </div>
  );
}
