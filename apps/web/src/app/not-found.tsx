import Link from 'next/link';
import { Notice } from '@/components/states';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-20 sm:px-6">
      <Notice title="There is no page at this address">
        <Link href="/" className="font-semibold text-petrol underline underline-offset-4">
          Go to the start page
        </Link>
      </Notice>
    </main>
  );
}
