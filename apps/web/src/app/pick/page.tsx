import type { Metadata } from 'next';
import { PickerOverview } from '@/features/picker/picker-overview';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Pick' };

export default function PickPage() {
  return (
    <AppShell role="PICKER">
      <PickerOverview />
    </AppShell>
  );
}
