import type { Metadata } from 'next';
import Link from 'next/link';
import { LoginForm } from '@/features/session/login-form';

export const metadata: Metadata = { title: 'Sign in' };

// Written out, because Next's own PageProps only exists after a build step that lint does not run.
interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function LoginPage({ searchParams }: Props) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-20">
      <h1 className="text-4xl font-extrabold sm:text-5xl">DarkStore OS</h1>
      <p className="mt-2 mb-10 max-w-prose text-lg text-steel">
        Run a 10-minute grocery store, from the order to the doorstep. You can{' '}
        <Link href="/shop" className="font-semibold text-petrol underline underline-offset-4">
          browse the shop
        </Link>{' '}
        without signing in.
      </p>
      <LoginForm
        next={typeof next === 'string' ? next : undefined}
        showDemo={process.env.SHOW_DEMO_ACCOUNTS === 'true'}
      />
    </main>
  );
}
