'use client';

import type { StorePlan as Plan } from '@darkstore/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/button';
import { Loading } from '@/components/states';
import { StorePlan, type Walker } from './store-plan';
import type { StoreScene } from './store-scene';

interface Props {
  plan: Plan;
  /** Says what the map shows, for people who cannot see it. */
  description: string;
  flagged: ReadonlySet<string>;
  selected: string | undefined;
  walkers: Walker[];
}

/** The store in 3D, with the flat plan for browsers that cannot show it and people who prefer it. */
export function StoreMap(props: Props) {
  const [isFlat, setIsFlat] = useState(false);
  const [isBroken, setIsBroken] = useState(false);
  const giveUp = useCallback(() => setIsBroken(true), []);

  if (isBroken) {
    return (
      <>
        <StorePlan {...props} />
        <p className="mt-2 text-sm text-steel">
          The 3D view does not work in this browser, so this is the flat plan.
        </p>
      </>
    );
  }
  return isFlat ? (
    <>
      <StorePlan {...props} />
      <div className="mt-3">
        <Button look="quiet" onClick={() => setIsFlat(false)}>
          3D view
        </Button>
      </div>
    </>
  ) : (
    <SceneView {...props} onFail={giveUp} onFlat={() => setIsFlat(true)} />
  );
}

const QUARTER = Math.PI / 4;

function SceneView({
  plan,
  description,
  flagged,
  selected,
  walkers,
  onFail,
  onFlat,
}: Props & { onFail: () => void; onFlat: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<StoreScene>();

  useEffect(() => {
    let isGone = false;
    let created: StoreScene | undefined;
    // Three.js is large, so it is fetched only when this view is shown. Everything that can
    // go wrong, from the download to the graphics card, ends in the flat plan.
    import('./store-scene')
      .then(({ createStoreScene }) => {
        if (isGone || !container.current) return;
        created = createStoreScene(container.current, plan, {
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onLost: onFail,
        });
        setScene(created);
      })
      .catch(() => {
        if (!isGone) onFail();
      });
    return () => {
      isGone = true;
      created?.dispose();
      setScene(undefined);
    };
  }, [plan, onFail]);

  useEffect(() => {
    scene?.update({ flagged, selected, walkers });
  }, [scene, flagged, selected, walkers]);

  return (
    <>
      <div className="relative bg-panel">
        <div
          ref={container}
          role="img"
          aria-label={description}
          className="relative aspect-[4/3] w-full select-none sm:aspect-[28/16]"
        />
        {!scene && <Loading label="Loading the 3D map" className="absolute inset-0" />}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button look="quiet" onClick={() => scene?.turn(-QUARTER)}>
          Turn left
        </Button>
        <Button look="quiet" onClick={() => scene?.turn(QUARTER)}>
          Turn right
        </Button>
        <Button look="quiet" onClick={onFlat}>
          Flat plan
        </Button>
      </div>
    </>
  );
}
