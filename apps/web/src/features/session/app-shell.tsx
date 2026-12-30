'use client';

import type { Role } from '@darkstore/contracts';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Button } from '@/components/button';
import { NavLinks } from '@/components/nav-links';
import { ShopNav } from '@/features/shop/shop-nav';
import { LoadFailed, Loading, Notice } from '@/components/states';
import { ROLE_HOME, ROLE_NAME } from './roles';
import { useSession, useSignOut } from './use-session';

/**
 * Page frame, for one role or, without one, for everybody. This only decides what
 * to show; the API makes its own check on every request, so nothing here is relied
 * on for protection.
 */
export function AppShell({ role, children }: { role?: Role; children: ReactNode }) {
  const session = useSession();
  const signOut = useSignOut();
  const router = useRouter();
  const path = usePathname();
  const user = session.data;

  useEffect(() => {
    if (role && user === null) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [role, user, router, path]);

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-panel focus:p-3"
      >
        Skip to content
      </a>
      <header className="bg-petrol-deep text-panel">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link
            href={user ? ROLE_HOME[user.role] : '/shop'}
            className="pt-1 text-lg font-extrabold outline-panel"
          >
            DarkStore OS
          </Link>
          {(!user || user.role === 'CUSTOMER') && <ShopNav />}
          {user?.role === 'MANAGER' && (
            <NavLinks
              label="Store"
              links={[
                { href: '/manage', label: 'Store' },
                { href: '/manage/stock', label: 'Stock' },
                { href: '/manage/restock', label: 'Restock' },
              ]}
            />
          )}
          {user === null && (
            <Link
              href={`/login?next=${encodeURIComponent(path)}`}
              className="flex min-h-11 items-center pt-1 text-sm font-semibold underline underline-offset-4 outline-panel"
            >
              Sign in
            </Link>
          )}
          {user && (
            <div className="flex items-center gap-4">
              <p className="pt-1 text-sm">
                {user.name}, {ROLE_NAME[user.role].toLowerCase()}
              </p>
              <button
                type="button"
                className="min-h-11 cursor-pointer pt-1 text-sm font-semibold underline underline-offset-4 outline-panel"
                disabled={signOut.isPending}
                onClick={() => signOut.mutate()}
              >
                {signOut.isPending ? 'Signing out' : 'Sign out'}
              </button>
            </div>
          )}
        </div>
        {signOut.isError && (
          <p role="alert" className="bg-fault px-4 py-2 text-center text-sm">
            You are still signed in. {signOut.error.message}.
          </p>
        )}
      </header>
      <main id="main" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {!role ? (
          children
        ) : session.isError ? (
          <LoadFailed error={session.error} onRetry={() => void session.refetch()} />
        ) : !user ? (
          <Loading label="Checking your session" />
        ) : user.role === role ? (
          children
        ) : (
          <Notice title={`This page is for ${ROLE_NAME[role].toLowerCase()}s`}>
            <p className="mb-4">You are signed in as a {ROLE_NAME[user.role].toLowerCase()}.</p>
            <Button onClick={() => router.push(ROLE_HOME[user.role])}>Go to your page</Button>
          </Notice>
        )}
      </main>
    </>
  );
}
