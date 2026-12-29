import '@fontsource-variable/overpass';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { RealtimeProvider } from '@/features/realtime/realtime-provider';
import { QueryProvider } from '@/lib/query-provider';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'DarkStore OS', template: '%s | DarkStore OS' },
  description: 'Ordering, picking and store management for a 10-minute grocery store',
};
export const viewport: Viewport = { themeColor: '#0a3d4d' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <QueryProvider>
          <RealtimeProvider>{children}</RealtimeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
