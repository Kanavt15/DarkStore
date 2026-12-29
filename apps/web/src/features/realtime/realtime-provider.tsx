'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from '@/features/session/use-session';
import { openConnection } from './connection';

const LiveContext = createContext(true);

const FALLBACK_POLL_MS = 5_000;

/** False once live updates have been missing for a few seconds. */
export const useIsLive = (): boolean => useContext(LiveContext);

/** For queries that live updates keep fresh: how often to ask while there are none. */
export function useFallbackPolling(): number | false {
  return useIsLive() ? false : FALLBACK_POLL_MS;
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  // Only watches the session. Pages that need one load it.
  const userId = useSession({ enabled: false }).data?.id;
  const [isLive, setIsLive] = useState(true);

  useEffect(() => {
    if (!userId) return;
    return openConnection(client, setIsLive);
  }, [client, userId]);

  return <LiveContext value={isLive}>{children}</LiveContext>;
}
