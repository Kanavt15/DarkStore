/** A shelf code as it is printed on the rack edge. */
export function ShelfTag({ code, active = false }: { code: string; active?: boolean }) {
  return (
    <span
      className={`inline-block min-w-14 rounded-sm border px-2 pt-1 pb-0.5 text-center leading-tight font-bold ${
        active ? 'border-ink bg-ink text-panel' : 'border-line bg-panel'
      }`}
    >
      {code}
    </span>
  );
}
