import { findCells, type StorePlan as Plan } from '@darkstore/contracts';

interface Props {
  plan: Plan;
  /** Says what the drawing shows, for people who cannot see it. */
  description: string;
  /** Shelf codes that need attention. */
  flagged?: ReadonlySet<string>;
  selected?: string;
}

/** The store floor drawn to scale, one unit per grid cell. */
export function StorePlan({ plan, description, flagged, selected }: Props) {
  const { rows } = plan.layout;
  const width = rows[0]?.length ?? 0;

  // Neighbouring wall cells are drawn as one bar, so no seams show between them.
  const walls = rows.flatMap((row, y) =>
    [...row.matchAll(/#+/g)].map((run) => ({ x: run.index, y, length: run[0].length })),
  );
  const packing = findCells(plan.layout, 'P');
  const racks = new Map<string, { x: number; top: number }>();
  for (const { code, x, y } of plan.shelves) {
    const letter = code.split('-')[0]!;
    racks.set(letter, { x, top: Math.min(y, racks.get(letter)?.top ?? y) });
  }
  const selectedShelf = plan.shelves.find((shelf) => shelf.code === selected);

  return (
    <svg
      viewBox={`0 0 ${width} ${rows.length}`}
      role="img"
      aria-label={description}
      className="block h-auto w-full bg-panel"
    >
      <g className="fill-ink" shapeRendering="crispEdges">
        {walls.map(({ x, y, length }) => (
          <rect key={`${x},${y}`} x={x} y={y} width={length} height={1} />
        ))}
      </g>
      {plan.shelves.map(({ code, x, y }) => (
        <rect
          key={code}
          x={x + 0.06}
          y={y + 0.06}
          width={0.88}
          height={0.88}
          className={flagged?.has(code) ? 'fill-tape' : 'fill-rack'}
        />
      ))}
      <g className="fill-steel" fontSize={0.85} fontWeight={700} textAnchor="middle">
        {[...racks].map(([letter, { x, top }]) => (
          <text key={letter} x={x + 0.5} y={top - 0.1}>
            {letter}
          </text>
        ))}
      </g>
      <g className="fill-petrol" shapeRendering="crispEdges">
        {packing.map(({ x, y }) => (
          <rect key={`${x},${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      {packing[0] && (
        <text
          x={packing[0].x + packing.length + 0.4}
          y={packing[0].y + 0.8}
          fontSize={0.85}
          fontWeight={700}
          className="fill-petrol"
        >
          Packing
        </text>
      )}
      {selectedShelf && (
        <rect
          x={selectedShelf.x + 0.1}
          y={selectedShelf.y + 0.1}
          width={0.8}
          height={0.8}
          fill="none"
          strokeWidth={0.22}
          className="stroke-ink"
        />
      )}
    </svg>
  );
}
