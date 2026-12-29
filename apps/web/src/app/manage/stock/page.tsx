import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Loading } from '@/components/states';
import { StockPage } from '@/features/manager/stock-page';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Stock' };

export default function Page() {
  return (
    <AppShell role="MANAGER">
      <Suspense fallback={<Loading label="Loading stock levels" className="h-96" />}>
        <StockPage />
      </Suspense>
    </AppShell>
  );
}
