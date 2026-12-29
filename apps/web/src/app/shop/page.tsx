import type { Metadata } from 'next';
import { Notice } from '@/components/states';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Shop' };

export default function ShopPage() {
  return (
    <AppShell role="CUSTOMER">
      <Notice title="The shop is not open yet">
        <p>You are signed in. Browsing and ordering are the next part to be built.</p>
      </Notice>
    </AppShell>
  );
}
