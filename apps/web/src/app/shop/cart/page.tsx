import type { Metadata } from 'next';
import { AppShell } from '@/features/session/app-shell';
import { CartPage } from '@/features/shop/cart-page';

export const metadata: Metadata = { title: 'Cart' };

export default function Page() {
  return (
    <AppShell role="CUSTOMER">
      <CartPage />
    </AppShell>
  );
}
