import type { Metadata } from 'next';
import { LoginForm } from '@/features/session/login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-20">
      <h1 className="text-4xl font-extrabold sm:text-5xl">DarkStore OS</h1>
      <p className="mt-2 mb-10 max-w-prose text-lg text-steel">
        Run a 10-minute grocery store, from the order to the doorstep.
      </p>
      <LoginForm
        next={typeof next === 'string' ? next : undefined}
        showDemo={process.env.SHOW_DEMO_ACCOUNTS === 'true'}
      />
    </main>
  );
}
