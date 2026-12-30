import type { StockLevel } from '@darkstore/contracts';
import { useEffect, useRef, type FormEvent } from 'react';
import { Button } from '@/components/button';
import { ShelfTag } from '@/components/shelf-tag';
import { formatPast } from '@/lib/due';
import { count, formatNumber } from '@/lib/number';
import { useNow } from '@/lib/use-now';
import { useSaveCount } from './use-store';

const describe = ({ name, unit }: StockLevel) => `${name} ${unit}`;

/** Shelves where a picker did not find what the books say. Somebody goes along and counts. */
export function CountList({ items, search }: { items: StockLevel[]; search: string }) {
  const save = useSaveCount();
  const list = useRef<HTMLUListElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  /** The row that was saved. It goes away, and the next shelf is then ready to type in. */
  const savedRow = useRef<number>(undefined);

  const { isSuccess } = save;
  useEffect(() => {
    if (!isSuccess || savedRow.current === undefined) return;
    const inputs = list.current?.querySelectorAll('input') ?? [];
    (inputs[Math.min(savedRow.current, inputs.length - 1)] ?? message.current)?.focus();
  }, [isSuccess]);

  const submit = (event: FormEvent<HTMLFormElement>, item: StockLevel, row: number) => {
    event.preventDefault();
    if (save.isPending) return;
    const counted = Number(new FormData(event.currentTarget).get('counted'));
    savedRow.current = row;
    save.mutate({ productId: item.productId, counted });
  };

  const saved =
    save.isSuccess &&
    save.data.products.find(({ productId }) => productId === save.variables.productId);

  return (
    <>
      <p className="mt-6 max-w-prose">
        A picker did not find everything that should be on these shelves. Count what is there now.
        Leave out what is in a picker’s bag: it is added for you.
      </p>
      <p
        ref={message}
        tabIndex={-1}
        role="status"
        className={saved ? 'mt-3 font-semibold outline-none' : 'sr-only'}
      >
        {saved && `Saved: ${formatNumber(save.variables.counted)} of ${describe(saved)}.`}
      </p>
      {save.isSuccess && save.data.shortBy > 0 && (
        <p role="alert" className="mt-3 max-w-prose border-l-4 border-tape bg-panel p-4">
          Customers have ordered {count(save.data.shortBy, 'more unit')} than there are. Pickers
          will mark them as missing, and the customers get the money for them back.
        </p>
      )}
      {items.length === 0 ? (
        <p className="mt-6 border-t border-line pt-6 text-lg">
          {search ? <>Nothing to count matches “{search}”.</> : 'No shelf has to be counted.'}
        </p>
      ) : (
        <ul ref={list} className="mt-6 divide-y divide-line border-y border-line">
          {items.map((item, row) => {
            const failed = save.isError && save.variables.productId === item.productId;
            return (
              <li key={item.productId} className="py-3">
                <form
                  className="flex flex-wrap items-center gap-x-4 gap-y-2"
                  onSubmit={(event) => submit(event, item, row)}
                >
                  <ShelfTag code={item.shelfCode} />
                  <label
                    htmlFor={`count-${item.productId}`}
                    className="min-w-0 flex-1 basis-40 leading-snug"
                  >
                    {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
                    <Since recountSince={item.recountSince!} />
                  </label>
                  <span className="flex gap-3 max-sm:w-full">
                    <input
                      id={`count-${item.productId}`}
                      name="counted"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={10_000}
                      required
                      placeholder="Units"
                      className="min-h-11 w-28 rounded border border-steel bg-panel px-3 pt-1 placeholder:text-steel max-sm:flex-1"
                    />
                    <Button
                      type="submit"
                      look="quiet"
                      aria-disabled={save.isPending}
                      aria-label={`Save the count of ${describe(item)}`}
                    >
                      Save
                    </Button>
                  </span>
                </form>
                {failed && (
                  <p role="alert" className="mt-2 text-fault">
                    Not saved. {save.error.message}.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Since({ recountSince }: { recountSince: string }) {
  return (
    <span className="block text-sm text-steel">
      Something was missing {formatPast(recountSince, useNow())}
    </span>
  );
}
