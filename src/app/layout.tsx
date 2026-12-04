import type { Metadata } from 'next';
import { Inter, Montserrat } from 'next/font/google';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { ThemeProvider } from '@/components/providers/ThemeProvider';
import { ToastProvider } from '@/components/providers/ToastProvider';
import { AuthProvider } from '@/components/providers/AuthProvider';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const montserrat = Montserrat({
  subsets: ['latin'],
  weight: ['400', '500', '700', '800', '900'],
  variable: '--font-montserrat',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://juj4.cepine.com'),
  title: 'JUJ4 - Your Premium Shopping Destination',
  description: 'Discover amazing products at unbeatable prices. Your premium shopping experience starts here.',
  icons: {
    icon: '/Logo.svg',
    apple: '/Logo.svg',
  },
  openGraph: {
    title: 'JUJ4 - Your Premium Shopping Destination',
    description: 'Discover amazing products at unbeatable prices. Your premium shopping experience starts here.',
    url: 'https://juj4.cepine.com',
    siteName: 'JUJ4',
    images: [
      {
        url: '/Logo.svg',
        width: 800,
        height: 600,
        alt: 'JUJ4 Logo',
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'JUJ4 - Your Premium Shopping Destination',
    description: 'Discover amazing products at unbeatable prices. Your premium shopping experience starts here.',
    images: ['/Logo.svg'],
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  keywords: ['e-commerce', 'shopping', 'premium products', 'JUJ4', 'online store'],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${montserrat.variable} ${inter.className} min-h-screen flex flex-col`} suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <AuthProvider>
            <ToastProvider>
              <Header />
              <main className="flex-1 flex flex-col">{children}</main>
              <Footer />
            </ToastProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
