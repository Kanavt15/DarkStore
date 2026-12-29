import type { Metadata } from 'next';
import { ManagerOverview } from '@/features/manager/manager-overview';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Manage' };

export default function ManagePage() {
  return (
    <AppShell role="MANAGER">
      <ManagerOverview />
    </AppShell>
  );
}
