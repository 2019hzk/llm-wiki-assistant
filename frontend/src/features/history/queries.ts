"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type CommitDiff,
  type CommitSummary,
  unwrapApi,
} from "@/api/client";

export const historyKeys = {
  all: ["history"] as const,
  diff: (hash: string) => ["history", "diff", hash] as const,
};

export function useHistoryQuery() {
  return useQuery<CommitSummary[]>({
    queryKey: historyKeys.all,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/history")),
  });
}

export function useCommitDiffQuery(commitHash: string | null) {
  return useQuery<CommitDiff>({
    queryKey: historyKeys.diff(commitHash ?? ""),
    queryFn: async () =>
      unwrapApi(
        await apiClient.GET("/api/v1/history/{commit_hash}/diff", {
          params: { path: { commit_hash: commitHash ?? "" } },
        })
      ),
    enabled: Boolean(commitHash),
  });
}

export function useRevertCommitMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (commitHash: string) =>
      unwrapApi(
        await apiClient.POST("/api/v1/history/{commit_hash}/revert", {
          params: { path: { commit_hash: commitHash } },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: historyKeys.all });
      qc.invalidateQueries({ queryKey: ["wiki"] });
    },
  });
}
