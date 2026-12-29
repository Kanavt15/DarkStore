import type { ReactNode } from 'react';
import { Button } from './button';

/** Holds the space content will take, so the page does not jump when it arrives. */
export function Loading({ label, className = 'h-40' }: { label: string; className?: string }) {
  return (
    <div role="status" className={`animate-pulse rounded bg-line/50 ${className}`}>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function LoadFailed({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div role="alert" className="border-l-4 border-fault bg-panel p-4">
      <p className="mb-3">This could not be loaded. {error.message}.</p>
      <Button look="quiet" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="max-w-prose">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children && <div className="mt-2 text-steel">{children}</div>}
    </div>
  );
}
