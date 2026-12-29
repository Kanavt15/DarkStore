import type { Metadata } from 'next';
import { ManagerPage } from '@/features/manager/manager-page';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Store' };

export default function Page() {
  return (
    <AppShell role="MANAGER">
      <ManagerPage />
    </AppShell>
  );
}
