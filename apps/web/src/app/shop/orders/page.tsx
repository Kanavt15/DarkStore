import type { Metadata } from 'next';
import { OrderList } from '@/features/orders/order-list';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Orders' };

export default function Page() {
  return (
    <AppShell role="CUSTOMER">
      <OrderList />
    </AppShell>
  );
}
