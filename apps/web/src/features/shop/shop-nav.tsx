'use client';

import { NavLinks } from '@/components/nav-links';
import { useCart } from './use-cart';

export function ShopNav() {
  const units = useCart().data?.lines.reduce((total, line) => total + line.qty, 0) ?? 0;
  return (
    <NavLinks
      label="Shop"
      links={[
        { href: '/shop', label: 'Shop' },
        { href: '/shop/orders', label: 'Orders' },
        { href: '/shop/cart', label: units > 0 ? `Cart (${units})` : 'Cart' },
      ]}
    />
  );
}
