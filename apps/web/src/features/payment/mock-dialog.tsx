'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/button';
import { formatPaise } from '@/lib/money';

/** Stands in for the payment provider's own screen. */
export function MockPaymentDialog({
  amountPaise,
  isBusy,
  onChoose,
  onClose,
}: {
  amountPaise: number;
  isBusy: boolean;
  onChoose: (outcome: 'success' | 'failure') => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="mock-title"
      onClose={onClose}
      className="m-auto w-full max-w-sm bg-panel p-6 text-ink backdrop:bg-ink/60"
    >
      <h2 id="mock-title" className="text-xl font-bold">
        Test payment
      </h2>
      <p className="mt-1 mb-5 text-steel">
        This stands in for a card or UPI screen. No money moves.
      </p>
      <div className="flex flex-col gap-3">
        <Button disabled={isBusy} onClick={() => onChoose('success')}>
          Approve {formatPaise(amountPaise)}
        </Button>
        <Button look="quiet" disabled={isBusy} onClick={() => onChoose('failure')}>
          Decline
        </Button>
        <Button look="quiet" onClick={() => dialog.current?.close()}>
          Close
        </Button>
      </div>
    </dialog>
  );
}
