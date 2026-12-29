'use client';

import { LoadFailed } from '@/components/states';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-5xl px-4 py-20 sm:px-6">
      <LoadFailed error={new Error('Something went wrong on this page')} onRetry={reset} />
    </main>
  );
}
