import type { Metadata } from 'next';
import { OrderDetail } from '@/features/manager/order-detail';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Order' };

export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return (
    <AppShell role="MANAGER">
      <OrderDetail orderId={orderId} />
    </AppShell>
  );
}
