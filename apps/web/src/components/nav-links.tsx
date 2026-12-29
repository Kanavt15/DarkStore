'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** The main links of one part of the site. The first is its home, so only an exact match counts. */
export function NavLinks({
  label,
  links,
}: {
  label: string;
  links: { href: string; label: string }[];
}) {
  const path = usePathname();
  return (
    <nav aria-label={label} className="order-last w-full sm:order-none sm:mr-auto sm:w-auto">
      <ul className="flex gap-6">
        {links.map(({ href, label }, index) => {
          const isCurrent = index === 0 ? path === href : path.startsWith(href);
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
