'use client';

import type { Product, SessionUser } from '@darkstore/contracts';
import Link from 'next/link';
import { formatPaise } from '@/lib/money';
import { QtyStepper } from './qty-stepper';

const FEW = 5;

/** A product shown as its shelf-edge label, clipped to the rail above it. */
export function ProductLabel({
  product,
  qty,
  user,
  signInPath,
}: {
  product: Product;
  qty: number;
  /** Undefined while the session is loading. */
  user: SessionUser | null | undefined;
  signInPath: string;
}) {
  const { name, unit, pricePaise, maxQty } = product;
  const isSoldOut = maxQty <= 0;

  return (
    <li className="flex flex-col border-t-8 border-petrol bg-panel shadow-[inset_-1px_0_var(--color-line)] p-4 pt-5">
      <p className={`text-2xl font-extrabold ${isSoldOut ? 'text-steel' : ''}`}>
        {formatPaise(pricePaise)}
      </p>
      <h2 className="mt-1 leading-snug font-semibold">{name}</h2>
      <p className="text-sm text-steel">{unit}</p>
      <div className="mt-auto pt-4">
        {maxQty > 0 && maxQty <= FEW && <p className="mb-1 text-sm">Only {maxQty} left</p>}
        {isSoldOut && qty === 0 ? (
          <p className="flex h-11 items-center text-steel">Out of stock</p>
        ) : user?.role === 'CUSTOMER' ? (
          <QtyStepper product={product} qty={qty} />
        ) : user === null ? (
          <Link
            href={signInPath}
            aria-label={`Sign in to add ${name}`}
            className="flex h-11 w-33 items-center justify-center rounded border border-petrol pt-0.5 font-semibold text-petrol hover:bg-petrol hover:text-panel"
          >
            Add
          </Link>
        ) : (
          // Staff can look but not buy, and a loading session keeps its space.
          <div className="h-11" />
        )}
      </div>
    </li>
  );
}
