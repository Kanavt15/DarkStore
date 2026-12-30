import type { Metadata } from 'next';
import { RestockPage } from '@/features/manager/restock-page';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Restock' };

export default function Page() {
  return (
    <AppShell role="MANAGER">
      <RestockPage />
    </AppShell>
  );
}
