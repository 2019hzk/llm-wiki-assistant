"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type LintHistoryItem,
  type LintReport,
  unwrapApi,
} from "@/api/client";

export const lintKeys = {
  all: ["lint"] as const,
  latest: ["lint", "latest"] as const,
  history: ["lint", "history"] as const,
};

export function useLatestLintQuery() {
  return useQuery<LintReport>({
    queryKey: lintKeys.latest,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/lint/latest")),
  });
}

export function useLintHistoryQuery() {
  return useQuery<LintHistoryItem[]>({
    queryKey: lintKeys.history,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/lint/history")),
  });
}

export function useRunLintMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (useAi: boolean) =>
      unwrapApi(await apiClient.POST("/api/v1/lint/run", { body: { use_ai: useAi } })),
    onSuccess: (report) => {
      qc.setQueryData(lintKeys.latest, report);
      qc.invalidateQueries({ queryKey: lintKeys.history });
    },
  });
}
