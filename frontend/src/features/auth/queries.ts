"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type AuthUser,
  type LoginPayload,
  type LogoutResult,
  unwrapApi,
} from "@/api/client";

export const authKeys = {
  me: ["auth", "me"] as const,
};

export function useAuthMeQuery() {
  return useQuery<AuthUser>({
    queryKey: authKeys.me,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/auth/me")),
    retry: false,
    staleTime: 60_000,
    meta: { silentError: true },
  });
}

export function useLoginMutation() {
  const qc = useQueryClient();
  return useMutation<AuthUser, Error, LoginPayload>({
    mutationFn: async (body) =>
      unwrapApi(await apiClient.POST("/api/v1/auth/login", { body })),
    meta: { silentError: true },
    onSuccess: (user) => {
      qc.setQueryData(authKeys.me, user);
      qc.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== "auth",
      });
    },
  });
}

export function useLogoutMutation() {
  const qc = useQueryClient();
  return useMutation<LogoutResult, Error, void>({
    mutationFn: async () => unwrapApi(await apiClient.POST("/api/v1/auth/logout")),
    onSuccess: () => {
      qc.clear();
    },
  });
}
