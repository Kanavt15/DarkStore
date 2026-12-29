'use client';

import { deliveryAddressSchema, type Cart, type DeliveryAddress } from '@darkstore/contracts';
import Link from 'next/link';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { Button } from '@/components/button';
import { Field } from '@/components/field';
import { LoadFailed, Loading, Notice } from '@/components/states';
import { formatPaise } from '@/lib/money';
import { QtyStepper } from './qty-stepper';
import { Totals } from './totals';
import { useCart } from './use-cart';
import { useCheckout } from './use-checkout';

export function CartPage() {
  const cart = useCart();
  if (cart.isError) return <LoadFailed error={cart.error} onRetry={() => void cart.refetch()} />;
  if (cart.isPending) return <Loading label="Loading your cart" className="h-96" />;
  if (cart.data.lines.length === 0) {
    return (
      <Notice title="Your cart is empty">
        <Link href="/shop" className="font-semibold text-petrol underline underline-offset-4">
          Find something to add
        </Link>
      </Notice>
    );
  }

  return (
    <>
      <h1 className="mb-6 text-3xl font-extrabold">Your cart</h1>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <CartLines cart={cart.data} />
        <Checkout cart={cart.data} />
      </div>
    </>
  );
}

function CartLines({ cart }: { cart: Cart }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {cart.lines.map((line) => (
        <li key={line.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
          <div className="min-w-40 flex-1 leading-snug">
            <p className="font-semibold">{line.name}</p>
            <p className="text-sm text-steel">
              {formatPaise(line.pricePaise)} for {line.unit}
            </p>
            {line.qty > line.maxQty && (
              <p className="mt-1 border-l-4 border-tape pl-2 text-sm">
                {line.maxQty > 0 ? `Only ${line.maxQty} left` : 'Out of stock. Remove it to order.'}
              </p>
            )}
          </div>
          <QtyStepper product={line} qty={line.qty} />
          <p className="w-full text-right font-bold sm:w-20">{formatPaise(line.lineTotalPaise)}</p>
        </li>
      ))}
    </ul>
  );
}

type AddressErrors = Partial<Record<keyof DeliveryAddress, string[]>>;

function Checkout({ cart }: { cart: Cart }) {
  const checkout = useCheckout();
  const [errors, setErrors] = useState<AddressErrors>({});
  const hasShortage = cart.lines.some((line) => line.qty > line.maxQty);
  const missingForFree = cart.freeDeliveryFromPaise - cart.subtotalPaise;
  // The next page is loading once the order is placed, so the button stays off.
  const isBusy = checkout.isPending || checkout.isSuccess;

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = deliveryAddressSchema.safeParse(Object.fromEntries(new FormData(form)));
    if (!parsed.success) {
      const { fieldErrors } = z.flattenError(parsed.error);
      setErrors(fieldErrors);
      const [first] = Object.keys(fieldErrors);
      form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    checkout.mutate({ address: parsed.data, expectedTotalPaise: cart.totalPaise });
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4 bg-panel p-5">
      <h2 className="text-xl font-bold">Deliver to</h2>
      <Field id="name" label="Name" autoComplete="name" error={errors.name?.[0]} />
      <Field
        id="phone"
        label="Mobile number"
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        error={errors.phone?.[0]}
      />
      <Field
        id="line1"
        label="Flat, building and street"
        autoComplete="street-address"
        error={errors.line1?.[0]}
      />
      <Field
        id="pincode"
        label="PIN code"
        inputMode="numeric"
        autoComplete="postal-code"
        error={errors.pincode?.[0]}
      />
      <Totals {...cart} />
      {missingForFree > 0 && (
        <p className="text-sm text-steel">
          Add {formatPaise(missingForFree)} more for free delivery.
        </p>
      )}
      {checkout.isError && (
        <p role="alert" className="border-l-4 border-fault pl-3">
          {checkout.error.message.replace(/\.$/, '')}.
        </p>
      )}
      <Button type="submit" className="w-full" disabled={isBusy || hasShortage}>
        {isBusy ? 'Placing your order' : `Place order for ${formatPaise(cart.totalPaise)}`}
      </Button>
      <p className="text-sm text-steel">
        You pay on the next page. Your items are held for you while you do.
      </p>
    </form>
  );
}
