'use client';

import { loginRequestSchema } from '@darkstore/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { Button } from '@/components/button';
import { landingPage } from './roles';
import { useSession, useSignIn } from './use-session';

const demoAccounts = [
  { email: 'customer@darkstore.test', role: 'Customer', name: 'Asha Rao' },
  { email: 'picker@darkstore.test', role: 'Picker', name: 'Imran Sheikh' },
  { email: 'manager@darkstore.test', role: 'Manager', name: 'Meera Nair' },
];

type FieldErrors = Partial<Record<'email' | 'password', string[]>>;

export function LoginForm({ next, showDemo }: { next?: string; showDemo: boolean }) {
  const router = useRouter();
  const session = useSession();
  const signIn = useSignIn();
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  const user = session.data;
  useEffect(() => {
    if (user) router.replace(landingPage(user.role, next));
  }, [user, router, next]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = loginRequestSchema.safeParse({ email, password: form.get('password') });
    if (!parsed.success) {
      const { fieldErrors } = z.flattenError(parsed.error);
      setErrors(fieldErrors);
      (fieldErrors.email ? emailInput : passwordInput).current?.focus();
      return;
    }
    setErrors({});
    signIn.mutate(parsed.data);
  }

  const field =
    'mt-1 block min-h-12 w-full rounded border border-steel bg-panel px-3 pt-1 aria-invalid:border-fault';

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-20">
      <form onSubmit={submit} noValidate className="space-y-5">
        <div>
          <label htmlFor="email" className="font-semibold">
            Email
          </label>
          <input
            ref={emailInput}
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email && 'email-error'}
            className={field}
          />
          {errors.email && (
            <p id="email-error" className="mt-1 text-sm text-fault">
              {errors.email[0]}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="password" className="font-semibold">
            Password
          </label>
          <input
            ref={passwordInput}
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password && 'password-error'}
            className={field}
          />
          {errors.password && (
            <p id="password-error" className="mt-1 text-sm text-fault">
              {errors.password[0]}
            </p>
          )}
        </div>
        {signIn.isError && (
          <p role="alert" className="border-l-4 border-fault bg-panel p-3">
            {signIn.error.message}.
          </p>
        )}
        <Button type="submit" className="w-full" disabled={signIn.isPending || Boolean(user)}>
          {signIn.isPending ? 'Signing in' : 'Sign in'}
        </Button>
      </form>

      {showDemo && (
        <section aria-labelledby="demo-heading">
          <h2 id="demo-heading" className="font-semibold">
            Demo accounts
          </h2>
          <p className="mt-1 max-w-prose text-steel">
            Pick one to fill in the email. The password is DEMO_PASSWORD in your .env file.
          </p>
          {/* Labels clipped to a rack rail, like prices on a shelf edge. */}
          <ul className="mt-6 grid max-w-lg grid-cols-3 gap-x-2 border-t-[10px] border-petrol sm:gap-x-4">
            {demoAccounts.map((account) => (
              <li key={account.email}>
                <button
                  type="button"
                  aria-pressed={email === account.email}
                  onClick={() => {
                    setEmail(account.email);
                    passwordInput.current?.focus();
                  }}
                  className="-mt-1 w-full cursor-pointer rounded-b border border-t-0 border-line bg-panel px-3 pt-5 pb-3 text-left sm:px-4 hover:border-steel aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-panel"
                >
                  <span className="block font-extrabold sm:text-xl">{account.role}</span>
                  <span className="block text-sm">{account.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
