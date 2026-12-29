import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Loading } from '@/components/states';
import { AppShell } from '@/features/session/app-shell';
import { Catalogue } from '@/features/shop/catalogue';

export const metadata: Metadata = { title: 'Shop' };

export default function ShopPage() {
  return (
    <AppShell>
      <Suspense fallback={<Loading label="Loading the shop" className="h-96" />}>
        <Catalogue />
      </Suspense>
    </AppShell>
  );
}
