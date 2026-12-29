'use client';

import { categoryListSchema, productPageSchema } from '@darkstore/contracts';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { Button } from '@/components/button';
import { LoadFailed, Loading } from '@/components/states';
import { useSession } from '@/features/session/use-session';
import { apiJson } from '@/lib/api';
import { ProductLabel } from './product-label';
import { useCart } from './use-cart';

const SEARCH_DELAY_MS = 250;

export function Catalogue() {
  const params = useSearchParams();
  const router = useRouter();
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';

  const { data: user } = useSession();
  const cart = useCart();
  const inCart = new Map(cart.data?.lines.map((line) => [line.id, line.qty]));

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiJson('/api/catalog/categories', categoryListSchema),
    staleTime: Infinity,
  });
  const products = useInfiniteQuery({
    queryKey: ['products', { q, category }],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ page: String(pageParam) });
      if (q) query.set('q', q);
      if (category) query.set('category', category);
      return apiJson(`/api/catalog/products?${query}`, productPageSchema);
    },
    initialPageParam: 1,
    getNextPageParam: (page) => page.nextPage,
    placeholderData: keepPreviousData,
  });

  function search(text: string) {
    clearTimeout(typing.current);
    typing.current = setTimeout(() => {
      // Searching covers the whole shop, so it leaves any category.
      router.replace(text.trim() ? `/shop?q=${encodeURIComponent(text.trim())}` : '/shop', {
        scroll: false,
      });
    }, SEARCH_DELAY_MS);
  }

  const categoryName = categories.data?.categories.find((item) => item.slug === category)?.name;
  const heading = q ? `Results for “${q}”` : (categoryName ?? 'Everything on the shelves');
  const labels = products.data?.pages.flatMap((page) => page.products) ?? [];
  const here = `/shop${params.size > 0 ? `?${params}` : ''}`;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <div className="space-y-5">
        <form
          role="search"
          onSubmit={(event) => event.preventDefault()}
          // Starts afresh when the search is cleared by choosing a category.
          key={q ? 'searching' : category}
        >
          <label htmlFor="search" className="font-semibold">
            Search
          </label>
          <input
            id="search"
            type="search"
            defaultValue={q}
            autoFocus={Boolean(q)}
            maxLength={60}
            placeholder="Milk, bread, soap"
            onChange={(event) => search(event.target.value)}
            className="mt-1 block min-h-12 w-full rounded border border-steel bg-panel px-3 pt-1 placeholder:text-steel"
          />
        </form>
        <nav aria-label="Categories" className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          <ul className="flex gap-x-5 lg:block">
            {[{ name: 'Everything', slug: '' }, ...(categories.data?.categories ?? [])].map(
              ({ name, slug }) => (
                <li key={slug}>
                  <Link
                    href={slug ? `/shop?category=${slug}` : '/shop'}
                    aria-current={!q && slug === category ? 'page' : undefined}
                    className="flex min-h-11 items-center pt-1 whitespace-nowrap hover:underline aria-[current=page]:font-bold aria-[current=page]:underline aria-[current=page]:decoration-4 aria-[current=page]:underline-offset-8"
                  >
                    {name}
                  </Link>
                </li>
              ),
            )}
          </ul>
        </nav>
      </div>

      <section aria-labelledby="products-heading">
        <h1 id="products-heading" className="mb-4 text-3xl font-extrabold">
          {heading}
        </h1>
        {products.isError ? (
          <LoadFailed error={products.error} onRetry={() => void products.refetch()} />
        ) : products.isPending ? (
          <Loading label="Loading products" className="h-96" />
        ) : labels.length === 0 ? (
          <p className="text-steel">
            Nothing here matches. Check the spelling, or{' '}
            <Link href="/shop" className="font-semibold text-petrol underline underline-offset-4">
              see everything
            </Link>
            .
          </p>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
              {labels.map((product) => (
                <ProductLabel
                  key={product.id}
                  product={product}
                  qty={inCart.get(product.id) ?? 0}
                  user={user}
                  signInPath={`/login?next=${encodeURIComponent(here)}`}
                />
              ))}
            </ul>
            {products.hasNextPage && (
              <Button
                look="quiet"
                className="mt-8"
                disabled={products.isFetchingNextPage}
                onClick={() => void products.fetchNextPage()}
              >
                {products.isFetchingNextPage ? 'Loading more' : 'Show more products'}
              </Button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
