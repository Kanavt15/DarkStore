'use client';

import type { Product } from '@darkstore/contracts';
import { useSetCartQty } from './use-cart';

const step =
  'grid size-11 cursor-pointer place-items-center pt-0.5 text-xl font-bold hover:bg-petrol-deep disabled:cursor-default disabled:opacity-50 disabled:hover:bg-petrol';

/** An Add button that turns into a minus/plus pair once the product is in the cart. */
export function QtyStepper({ product, qty }: { product: Product; qty: number }) {
  const setQty = useSetCartQty();
  const change = (next: number) => setQty.mutate({ product, qty: next });

  return (
    <div>
      <div className="flex h-11 w-33 items-stretch overflow-hidden rounded bg-petrol text-panel">
        {qty === 0 ? (
          <button
            type="button"
            className="flex-1 cursor-pointer pt-0.5 font-semibold -outline-offset-4 outline-panel hover:bg-petrol-deep"
            aria-label={`Add ${product.name}`}
            onClick={() => change(1)}
          >
            Add
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`${step} -outline-offset-4 outline-panel`}
              aria-label={`One less ${product.name}`}
              onClick={() => change(qty - 1)}
            >
              −
            </button>
            <span className="grid flex-1 place-items-center pt-0.5 font-bold" aria-live="polite">
              {qty}
              <span className="sr-only"> {product.name} in your cart</span>
            </span>
            <button
              type="button"
              className={`${step} -outline-offset-4 outline-panel`}
              aria-label={`One more ${product.name}`}
              disabled={qty >= product.maxQty}
              onClick={() => change(qty + 1)}
            >
              +
            </button>
          </>
        )}
      </div>
      {setQty.isError && (
        <p role="alert" className="mt-1 text-sm text-fault">
          Not saved. {setQty.error.message}.
        </p>
      )}
    </div>
  );
}
