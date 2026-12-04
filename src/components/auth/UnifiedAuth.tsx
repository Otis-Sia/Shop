'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { login, register, loginWithGoogle, checkEmailExists, subscribeToAuthChanges, getUserProfile } from '@/lib/api/auth';
import { syncLocalCartToFirestore } from '@/lib/api/cart';
import { syncLocalWishlistToFirestore } from '@/lib/api/wishlist';
import Icon from '@/components/Icon';

interface UnifiedAuthProps {
  initialTab?: 'login' | 'signup';
}

function getSafeRedirect(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}

function GoogleLogoSvg() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="w-5 h-5 shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function UnifiedAuthContent({ initialTab = 'login' }: UnifiedAuthProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeRedirect = getSafeRedirect(searchParams.get('redirect'));

  const [step, setStep] = useState<'email' | 'login' | 'signup'>('email');

  // Fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  // Status fields
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const navigatePostAuth = (userRole: string) => {
    if (safeRedirect) {
      if (safeRedirect.startsWith('/admin') && userRole !== 'admin' && userRole !== 'merchant') {
        router.push('/products');
      } else {
        router.push(safeRedirect);
      }
      return;
    }

    if (userRole === 'admin' || userRole === 'merchant') {
      router.push('/admin');
    } else {
      router.push('/products');
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeToAuthChanges(async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const profile = await getUserProfile(firebaseUser.uid);
          if (profile) {
            const userRole = profile.role || 'customer';
            if (safeRedirect) {
              if (safeRedirect.startsWith('/admin') && userRole !== 'admin' && userRole !== 'merchant') {
                router.push('/products');
              } else {
                router.push(safeRedirect);
              }
            } else if (userRole === 'admin' || userRole === 'merchant') {
              router.push('/admin');
            } else {
              router.push('/products');
            }
          }
        } catch (err) {
          console.error('Error fetching profile for redirect', err);
        }
      }
    });
    return () => unsubscribe();
  }, [router, safeRedirect]);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setError('');
    setSubmitting(true);
    try {
      const exists = await checkEmailExists(email);
      if (exists) {
        setStep('login');
      } else {
        setStep('signup');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await login({ email, password });
      await Promise.all([
        syncLocalCartToFirestore(user.uid),
        syncLocalWishlistToFirestore(user.uid),
      ]);

      const userRole = (user as any).role || 'customer';
      navigatePostAuth(userRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred during sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await register({
        email,
        password,
        first_name: firstName,
        last_name: lastName,
        phone,
        role: 'customer',
      });
      await Promise.all([
        syncLocalCartToFirestore(user.uid),
        syncLocalWishlistToFirestore(user.uid),
      ]);

      const userRole = (user as any).role || 'customer';
      navigatePostAuth(userRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred during registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-grow flex items-center justify-center py-20 px-4 md:px-16 min-h-[calc(100vh-140px)]">
      <div className="w-full max-w-[1100px] grid grid-cols-1 lg:grid-cols-2 gap-0 border-2 border-on-background overflow-hidden bg-surface">
        {/* Left Side: Brand Information Panel */}
        <div className="order-2 lg:order-1 relative bg-[#1a1c1c] text-white flex flex-col justify-center p-12 lg:p-16 space-y-6 min-h-[400px] overflow-hidden">
          <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
            <div className="absolute top-[10%] left-[8%] w-28 h-28 border-2 border-primary-container/25 rotate-45" />
            <div className="absolute bottom-[12%] right-[10%] w-40 h-40 border-2 border-white/10 rotate-12" />
            <div className="absolute top-[48%] right-[22%] w-16 h-16 bg-primary-container/10 rotate-45" />
          </div>
          <div className="relative z-10">
            <span className="inline-block bg-primary-container text-on-primary-container font-extrabold text-[10px] md:text-xs px-2 py-1 md:px-3 md:py-1 mb-4 uppercase tracking-widest">
              {initialTab === 'signup' ? 'Create Account' : 'Join Us'}
            </span>
            <h1 className="font-headline-md text-2xl md:text-4xl font-black mb-4 md:mb-6 leading-tight uppercase tracking-tight text-white">
              Member Access Only.
            </h1>
            <p className="font-body-md text-xs md:text-base max-w-[400px] mb-6 md:mb-8 leading-relaxed text-gray-300">
              Unlock high-velocity retail experiences, priority shipping, and exclusive product drops. The journey to excellence starts here.
            </p>
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <Icon name="bolt" className="text-primary-container text-2xl" />
                <span className="font-bold text-sm tracking-wide">Instant M-Pesa Checkout</span>
              </div>
              <div className="flex items-center gap-3">
                <Icon name="local_shipping" className="text-primary-container text-2xl" />
                <span className="font-bold text-sm tracking-wide">Fast Nationwide Delivery</span>
              </div>
              <div className="flex items-center gap-3">
                <Icon name="loyalty" className="text-primary-container text-2xl" />
                <span className="font-bold text-sm tracking-wide">Early Access to Sales</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Step-by-Step Form Panel */}
        <div className="order-1 lg:order-2 p-8 md:p-12 lg:p-16 flex flex-col justify-center bg-surface min-h-[550px]">
          {/* Header Area depending on step */}
          <div className="mb-8">
            {step === 'email' && (
              <>
                <h2 className="font-headline-md text-xl md:text-2xl font-black uppercase text-on-background mb-2">
                  {initialTab === 'signup' ? 'Get Started' : 'Welcome'}
                </h2>
                <p className="text-secondary text-xs md:text-sm">
                  Enter your email to sign in or create an account.
                </p>
              </>
            )}
            {step === 'login' && (
              <>
                <h2 className="font-headline-md text-xl md:text-2xl font-black uppercase text-on-background mb-2">Welcome Back</h2>
                <div className="flex items-center gap-2 mb-4">
                  <span className="font-bold text-xs md:text-sm text-secondary">{email}</span>
                  <button type="button" onClick={() => setStep('email')} className="text-[10px] md:text-xs uppercase font-bold text-primary-container hover:underline">Edit</button>
                </div>
                <p className="text-secondary text-xs md:text-sm">Please enter your password to continue.</p>
              </>
            )}
            {step === 'signup' && (
              <>
                <h2 className="font-headline-md text-xl md:text-2xl font-black uppercase text-on-background mb-2">Create Account</h2>
                <div className="flex items-center gap-2 mb-4">
                  <span className="font-bold text-xs md:text-sm text-secondary">{email}</span>
                  <button type="button" onClick={() => setStep('email')} className="text-[10px] md:text-xs uppercase font-bold text-primary-container hover:underline">Edit</button>
                </div>
                <p className="text-secondary text-xs md:text-sm">It looks like you are new here. Let&apos;s get you set up.</p>
              </>
            )}
          </div>

          {/* Error Message Box */}
          {error && (
            <div className="p-4 mb-6 bg-error-container border-2 border-error text-on-error-container font-semibold text-sm">
              {error}
            </div>
          )}

          {/* Step 1: Email Form */}
          {step === 'email' && (
            <form onSubmit={handleEmailSubmit} className="space-y-6">
              <div className="space-y-2">
                <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="email">
                  Email Address
                </label>
                <input
                  className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                  id="email"
                  placeholder="name@domain.com"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </div>

              <button
                className="w-full h-14 bg-on-background text-background font-headline-md font-bold uppercase tracking-wider text-sm transition-all active:scale-[0.98] border-b-4 border-primary-container flex items-center justify-center hover:bg-neutral-800"
                type="submit"
                disabled={submitting}
              >
                {submitting ? 'Checking...' : 'Continue'}
              </button>

              <div className="relative py-4">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-surface-container-highest"></div>
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-surface px-3 text-secondary font-bold tracking-wider">
                    Or continue with
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  try {
                    setError('');
                    setSubmitting(true);
                    const user = await loginWithGoogle();
                    await Promise.all([
                      syncLocalCartToFirestore(user.uid),
                      syncLocalWishlistToFirestore(user.uid),
                    ]);

                    const userRole = (user as any).role || 'customer';
                    navigatePostAuth(userRole);
                  } catch (err: any) {
                    setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
                    setSubmitting(false);
                  }
                }}
                className="w-full h-14 border-2 border-on-background flex items-center justify-center gap-2 font-bold text-xs uppercase tracking-wider hover:bg-surface-container-low transition-colors disabled:opacity-50"
              >
                <GoogleLogoSvg />
                Google
              </button>
            </form>
          )}

          {/* Step 2A: Login Form */}
          {step === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-6">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="login-pass">
                    Password
                  </label>
                  <Link className="text-xs font-bold text-secondary hover:text-primary-container underline uppercase tracking-wider" href="/forgot-password">
                    Forgot?
                  </Link>
                </div>
                <input
                  className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                  id="login-pass"
                  placeholder="••••••••"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                />
              </div>

              <div className="flex items-center gap-3 py-1">
                <input
                  className="w-5 h-5 border-2 border-on-background text-on-background focus:ring-0 rounded-none cursor-pointer accent-on-background"
                  id="remember"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <label className="text-xs font-bold uppercase tracking-wider cursor-pointer text-on-background select-none" htmlFor="remember">
                  Stay logged in for 30 days
                </label>
              </div>

              <button
                className="w-full h-14 bg-primary-container text-on-primary-container font-headline-md font-bold uppercase tracking-wider text-sm transition-all active:scale-[0.98] border-b-4 border-on-background flex items-center justify-center hover:bg-amber-500"
                type="submit"
                disabled={submitting}
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}

          {/* Step 2B: Signup Form */}
          {step === 'signup' && (
            <form onSubmit={handleSignupSubmit} className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="first-name">
                    First Name
                  </label>
                  <input
                    className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                    id="first-name"
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    autoComplete="given-name"
                    autoFocus
                  />
                </div>
                <div className="space-y-2">
                  <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="last-name">
                    Last Name
                  </label>
                  <input
                    className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                    id="last-name"
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    autoComplete="family-name"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="phone">
                  Phone Number
                </label>
                <input
                  className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                  id="phone"
                  placeholder="e.g. +254 700 000 000"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                />
              </div>

              <div className="space-y-2">
                <label className="font-bold text-xs tracking-wider block text-on-background uppercase" htmlFor="signup-pass">
                  Create Password
                </label>
                <input
                  className="w-full h-14 px-4 border border-on-background rounded-none font-medium transition-all bg-surface text-on-surface"
                  id="signup-pass"
                  placeholder="Min. 8 characters"
                  type="password"
                  minLength={6}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </div>

              <p className="text-xs text-secondary leading-relaxed">
                By creating an account, you agree to our <Link className="underline font-bold text-on-background hover:text-primary-container" href="/terms">Terms of Service</Link> and <Link className="underline font-bold text-on-background hover:text-primary-container" href="/privacy">Privacy Policy</Link>.
              </p>

              <button
                className="w-full h-14 bg-on-background text-background font-headline-md font-bold uppercase tracking-wider text-sm transition-all active:scale-[0.98] border-b-4 border-primary-container flex items-center justify-center hover:bg-neutral-800"
                type="submit"
                disabled={submitting}
              >
                {submitting ? 'Creating account...' : 'Create Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function UnifiedAuth(props: UnifiedAuthProps) {
  return (
    <Suspense
      fallback={
        <div className="flex-grow flex items-center justify-center py-20 min-h-[calc(100vh-140px)]">
          <Icon name="sync" className="text-4xl animate-spin text-primary-container" />
        </div>
      }
    >
      <UnifiedAuthContent {...props} />
    </Suspense>
  );
}
