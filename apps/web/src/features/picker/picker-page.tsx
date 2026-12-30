'use client';

import { useEffect, useRef } from 'react';
import { LoadFailed, Loading } from '@/components/states';
import { OrderQueue } from './order-queue';
import { Trip } from './trip';
import { useWork } from './use-work';

export function PickerPage() {
  const work = useWork();
  const heading = useRef<HTMLHeadingElement>(null);

  // Moving between the queue and a trip replaces the screen, so focus moves with it.
  const view = work.data && (work.data.pick?.id ?? 'queue');
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current && view !== lastView.current) {
      heading.current?.focus();
      window.scrollTo(0, 0);
    }
    lastView.current = view;
  }, [view]);

  if (!work.data) {
    return work.isError ? (
      <LoadFailed error={work.error} onRetry={() => void work.refetch()} />
    ) : (
      <Loading label="Loading your orders" className="h-96" />
    );
  }
  const { pick, calledOff, putBacks } = work.data;
  return pick ? (
    <Trip key={pick.id} trip={pick} calledOff={calledOff} putBacks={putBacks} heading={heading} />
  ) : (
    <OrderQueue work={work.data} heading={heading} />
  );
}
