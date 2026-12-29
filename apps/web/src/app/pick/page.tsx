import type { Metadata } from 'next';
import { PickerPage } from '@/features/picker/picker-page';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Pick' };

export default function PickPage() {
  return (
    <AppShell role="PICKER">
      <PickerPage />
    </AppShell>
  );
}
