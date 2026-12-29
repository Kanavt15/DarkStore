'use client';

import { cartSchema, type Cart, type Product } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/features/session/use-session';
import { apiJson } from '@/lib/api';

export const CART_KEY = ['cart'] as const;

export function useCart() {
  const { data: user } = useSession();
  return useQuery({
    queryKey: CART_KEY,
    queryFn: () => apiJson('/api/cart', cartSchema),
    enabled: user?.role === 'CUSTOMER',
  });
}

function withQty(cart: Cart, product: Product, qty: number): Cart {
  const changed = { ...product, qty, lineTotalPaise: product.pricePaise * qty };
  const isInCart = cart.lines.some((line) => line.id === product.id);
  const lines = isInCart
    ? cart.lines.map((line) => (line.id === product.id ? changed : line))
    : [...cart.lines, changed];
  return { ...cart, lines: lines.filter((line) => line.qty > 0) };
}

/**
 * Sets how many of a product are in the cart. The number changes on screen at
 * once. Requests run one at a time, and only the last answer replaces what is
 * shown, so quick taps never make the number jump back.
 */
export function useSetCartQty() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: CART_KEY,
    scope: { id: 'cart' },
    mutationFn: ({ product, qty }: { product: Product; qty: number }) =>
      apiJson(`/api/cart/items/${product.id}`, cartSchema, { method: 'PUT', body: { qty } }),
    onMutate: async ({ product, qty }) => {
      await client.cancelQueries({ queryKey: CART_KEY });
      client.setQueryData<Cart>(CART_KEY, (cart) => cart && withQty(cart, product, qty));
    },
    onSuccess: (cart) => {
      const isLast = client.isMutating({ mutationKey: CART_KEY }) === 1;
      if (isLast) client.setQueryData(CART_KEY, cart);
    },
    onError: () => client.invalidateQueries({ queryKey: CART_KEY }),
  });
}
