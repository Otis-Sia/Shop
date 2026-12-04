'use client';

import { useState } from 'react';
import { STORE_CONFIG } from '@/lib/config/store';

export default function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setSubscribed(true);
        setEmail('');
        setTimeout(() => setSubscribed(false), 4000);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not subscribe. Please check your email and try again.');
      }
    } catch (err) {
      console.error('Failed to subscribe:', err);
      setError('Network error. Please try again later.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <form onSubmit={handleSubscribe} className="flex flex-col sm:flex-row gap-3 max-w-lg mx-auto">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="YOUR EMAIL ADDRESS"
          aria-label="Your email address"
          required
          className="flex-1 px-5 py-4 border-2 border-on-surface bg-surface text-on-surface font-body-md font-semibold text-sm uppercase tracking-wider placeholder:text-secondary/60 focus:border-primary-container outline-none transition-colors"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-8 py-4 bg-primary-container text-on-primary-container border-2 border-on-surface font-headline-md font-bold uppercase tracking-wider text-sm transition-all active:scale-95 shadow-[4px_4px_0px_0px_var(--color-on-surface)] active:translate-y-0.5 active:shadow-[1px_1px_0px_0px_var(--color-on-surface)] hover:bg-amber-500 whitespace-nowrap disabled:opacity-50"
        >
          {loading ? 'Subscribing...' : subscribed ? 'Subscribed' : 'Subscribe'}
        </button>
      </form>

      {error && (
        <p className="mt-4 text-xs font-bold text-error uppercase tracking-widest">
          {error}
        </p>
      )}

      {subscribed && (
        <p className="mt-4 text-xs font-bold text-green-700 uppercase tracking-widest animate-pulse">
          Welcome to the {STORE_CONFIG.name} community!
        </p>
      )}
    </div>
  );
}
