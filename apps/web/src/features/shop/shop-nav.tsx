'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCart } from './use-cart';

export function ShopNav() {
  const path = usePathname();
  const units = useCart().data?.lines.reduce((total, line) => total + line.qty, 0) ?? 0;

  const links = [
    { href: '/shop', label: 'Shop' },
    { href: '/shop/orders', label: 'Orders' },
    { href: '/shop/cart', label: units > 0 ? `Cart (${units})` : 'Cart' },
  ];
  return (
    <nav aria-label="Shop" className="order-last w-full sm:order-none sm:mr-auto sm:w-auto">
      <ul className="flex gap-6">
        {links.map(({ href, label }) => {
          const isCurrent = href === '/shop' ? path === href : path.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={isCurrent ? 'page' : undefined}
                className="flex min-h-11 items-center border-b-4 border-transparent pt-2 font-semibold outline-panel aria-[current=page]:border-panel"
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
