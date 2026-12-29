import { findCells, type Cell, type StorePlan as Plan, type Walk } from '@darkstore/contracts';
import { useEffect, useState } from 'react';
import { isWalking, walkPosition } from './walk-position';

export interface Walker {
  id: string;
  /** Written next to them. */
  name: string;
  walk: Walk;
}

interface Props {
  plan: Plan;
  /** Says what the drawing shows, for people who cannot see it. */
  description: string;
  /** Shelf codes that need attention. */
  flagged?: ReadonlySet<string>;
  selected?: string;
  walkers?: Walker[];
}

const NOBODY: Walker[] = [];

/** The store floor drawn to scale, one unit per grid cell. */
export function StorePlan({ plan, description, flagged, selected, walkers = NOBODY }: Props) {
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
      {walkers.map(({ id, walk }) => (
        <Route key={id} walk={walk} />
      ))}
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
      <g
        className="fill-steel stroke-panel"
        fontSize={0.85}
        fontWeight={700}
        textAnchor="middle"
        strokeWidth={0.35}
        paintOrder="stroke"
      >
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
          strokeWidth={0.35}
          paintOrder="stroke"
          className="fill-petrol stroke-panel"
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
      <Walkers walkers={walkers} />
    </svg>
  );
}

const points = (cells: Cell[]) => cells.map(({ x, y }) => `${x + 0.5},${y + 0.5}`).join(' ');

/** The way to the next shelf is solid; what comes after it is dotted. */
function Route({ walk: { path, nextStop } }: { walk: Walk }) {
  const line = { fill: 'none', className: 'stroke-petrol', strokeLinejoin: 'round' } as const;
  return (
    <>
      <polyline
        {...line}
        points={points(path.slice(nextStop))}
        strokeWidth={0.16}
        strokeLinecap="round"
        strokeDasharray="0.01 0.5"
      />
      <polyline {...line} points={points(path.slice(0, nextStop + 1))} strokeWidth={0.24} />
    </>
  );
}

const TICK_MS = 250;

/** Redrawn by itself, because people move while the rest of the plan stands still. */
function Walkers({ walkers }: { walkers: Walker[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (!walkers.some(({ walk }) => isWalking(walk, time))) clearInterval(timer);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [walkers]);

  return walkers.map(({ id, name, walk }) => {
    const { x, y } = walkPosition(walk, now);
    return (
      <g
        key={id}
        className="transition-transform duration-250 ease-linear"
        style={{ transform: `translate(${x + 0.5}px, ${y + 0.5}px)` }}
      >
        <circle r={0.55} strokeWidth={0.18} className="fill-petrol stroke-panel" />
        <text
          y={-0.8}
          textAnchor="middle"
          fontSize={0.95}
          fontWeight={700}
          strokeWidth={0.3}
          paintOrder="stroke"
          className="fill-petrol-deep stroke-panel"
        >
          {name}
        </text>
      </g>
    );
  });
}
