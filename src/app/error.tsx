'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error:', error);
  }, [error]);

  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center bg-background text-on-surface">
      <div className="max-w-md w-full bg-surface border-4 border-on-surface p-8 md:p-12 shadow-[8px_8px_0px_0px_var(--color-on-surface)] space-y-6">
        <div className="w-16 h-16 bg-error-container text-on-error-container border-2 border-error flex items-center justify-center mx-auto">
          <Icon name="error" className="text-3xl text-error" />
        </div>
        <h1 className="font-headline-md text-2xl font-black uppercase tracking-tight">
          Something went wrong
        </h1>
        <p className="font-body-md text-sm text-secondary leading-relaxed">
          An unexpected error occurred while loading this page. You can try refreshing or returning to the storefront.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 pt-4">
          <button
            type="button"
            onClick={() => reset()}
            className="flex-1 py-3 px-6 bg-primary-container text-on-primary-container border-2 border-on-surface font-headline-md font-bold text-xs uppercase tracking-wider shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] transition-all hover:bg-amber-500"
          >
            Try Again
          </button>
          <Link
            href="/"
            className="flex-1 py-3 px-6 bg-surface text-on-surface border-2 border-on-surface font-headline-md font-bold text-xs uppercase tracking-wider shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] transition-all hover:bg-surface-container"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
