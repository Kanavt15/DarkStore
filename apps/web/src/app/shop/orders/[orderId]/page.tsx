import type { Metadata } from 'next';
import { OrderPage } from '@/features/orders/order-page';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Order' };

export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return (
    <AppShell role="CUSTOMER">
      <OrderPage orderId={orderId} />
    </AppShell>
  );
}
