import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { DevDataBanner, SiteFooter, SiteHeader } from '@/components/layout/site-chrome';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'latin-ext'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'GoalPredict: football prediction analytics', template: '%s · GoalPredict' },
  description: 'Statistical football predictions: expected goals, 1X2 probabilities and exact scores from a Poisson model, with transparent accuracy tracking.',
};

export const viewport: Viewport = { themeColor: '#0a1020', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh font-sans antialiased">
        <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
          Skip to content
        </a>
        <DevDataBanner />
        <SiteHeader />
        <main id="content" className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
