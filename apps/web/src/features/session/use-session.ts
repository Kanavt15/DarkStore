'use client';

import { sessionResponseSchema, type LoginRequest, type SessionUser } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiJson, apiSend } from '@/lib/api';
import { SESSION_KEY } from '@/lib/query-provider';

/** The signed-in user, or null when nobody is signed in. */
export function useSession() {
  return useQuery<SessionUser | null>({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      try {
        return (await apiJson('/api/auth/me', sessionResponseSchema)).user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
  });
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
    onSuccess: ({ user }) => {
      // Nothing cached for a previous user may carry over.
      client.clear();
      client.setQueryData(SESSION_KEY, user);
    },
  });
}

export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiSend('/api/auth/logout', { method: 'POST', refreshOn401: false }),
    onSuccess: () => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
      client.setQueryData(SESSION_KEY, null);
    },
  });
}
