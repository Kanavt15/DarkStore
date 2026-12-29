'use client';

import { sessionResponseSchema, type LoginRequest, type SessionUser } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiError, apiJson, apiSend } from '@/lib/api';
import { SESSION_KEY } from '@/lib/query-provider';

/** The signed-in user, or null when nobody is signed in. Renews an expired session. */
export async function fetchSession(): Promise<SessionUser | null> {
  try {
    return (await apiJson('/api/auth/me', sessionResponseSchema)).user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function useSession(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: SESSION_KEY, queryFn: fetchSession, ...options });
}

/**
 * Nothing cached for one user may carry over to the next. The session entry itself
 * is changed and not removed, because the live connection is watching it.
 */
function changeUser(client: QueryClient, user: SessionUser | null) {
  client.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
  client.setQueryData(SESSION_KEY, user);
}

export function useSignIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (credentials: LoginRequest) =>
      apiJson('/api/auth/login', sessionResponseSchema, {
        method: 'POST',
        body: credentials,
        refreshOn401: false,
      }),
    onSuccess: ({ user }) => changeUser(client, user),
  });
}

export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiSend('/api/auth/logout', { method: 'POST', refreshOn401: false }),
    onSuccess: () => changeUser(client, null),
  });
}
