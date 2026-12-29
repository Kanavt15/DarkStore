'use client';

import {
  mockPaymentResponseSchema,
  paymentSessionSchema,
  type ConfirmPayment,
  type OrderDetail,
} from '@darkstore/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button } from '@/components/button';
import { useCancelOrder, useRefreshOrder } from '@/features/orders/use-orders';
import { apiJson, apiSend } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { MockPaymentDialog } from './mock-dialog';
import { payWithRazorpay } from './razorpay';

/** Shown while an order waits for payment. */
export function PayPanel({ order }: { order: OrderDetail }) {
  const [isMockOpen, setIsMockOpen] = useState(false);
  const refresh = useRefreshOrder(order.id);
  const cancel = useCancelOrder(order.id);

  const confirm = (proof: ConfirmPayment) =>
    apiSend(`/api/orders/${order.id}/payment/confirm`, { method: 'POST', body: proof });

  const start = useMutation({
    mutationFn: async () => {
      const session = await apiJson(
        `/api/orders/${order.id}/payment-session`,
        paymentSessionSchema,
        { method: 'POST' },
      );
      if (session.provider === 'MOCK') {
        setIsMockOpen(true);
        return;
      }
      const { name, phone } = order.deliveryAddress;
      const proof = await payWithRazorpay(session, { name, contact: phone });
      if (proof) await confirm(proof);
    },
    onSettled: refresh,
  });

  const mockPay = useMutation({
    mutationFn: async (outcome: 'success' | 'failure') => {
      const { proof } = await apiJson(
        `/api/mock-gateway/orders/${order.id}/pay`,
        mockPaymentResponseSchema,
        { method: 'POST', body: { outcome } },
      );
      if (proof) await confirm(proof);
    },
    onSettled: async () => {
      await refresh();
      setIsMockOpen(false);
    },
  });

  const error = start.error ?? mockPay.error ?? cancel.error;
  const isBusy = start.isPending || mockPay.isPending || cancel.isPending;

  return (
    <section aria-label="Payment" className="border-l-8 border-tape bg-panel p-5">
      <p className="text-lg">
        Your items are held for <TimeLeft until={order.reservationExpiresAt} />.
      </p>
      {order.payment.status === 'FAILED' && (
        <p role="alert" className="mt-2">
          The payment was declined. You can try again.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-fault">
          {error.message.replace(/\.$/, '')}.
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <Button disabled={isBusy} onClick={() => start.mutate()}>
          Pay {formatPaise(order.totalPaise)}
        </Button>
        <Button look="quiet" disabled={isBusy} onClick={() => cancel.mutate()}>
          {cancel.isPending ? 'Cancelling' : 'Cancel order'}
        </Button>
      </div>
      {isMockOpen && (
        <MockPaymentDialog
          amountPaise={order.totalPaise}
          isBusy={mockPay.isPending}
          onChoose={(outcome) => mockPay.mutate(outcome)}
          onClose={() => setIsMockOpen(false)}
        />
      )}
    </section>
  );
}

function TimeLeft({ until }: { until: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.ceil((Date.parse(until) - now) / 1_000));
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <strong role="timer" className="tabular-nums">
      {text}
    </strong>
  );
}
