"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type HealthResponse,
  type RuntimeSettings,
  type SettingsUpdatePayload,
  unwrapApi,
} from "@/api/client";

export const settingsKeys = {
  all: ["settings"] as const,
  health: ["health", "ready"] as const,
};

export function useSettingsQuery() {
  return useQuery<RuntimeSettings>({
    queryKey: settingsKeys.all,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/settings")),
    meta: { silentError: true },
  });
}

export function useHealthQuery() {
  return useQuery<HealthResponse>({
    queryKey: settingsKeys.health,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/health/ready")),
    refetchInterval: 15_000,
    retry: false,
    meta: { silentError: true },
  });
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: SettingsUpdatePayload) =>
      unwrapApi(await apiClient.PUT("/api/v1/settings", { body })),
    onSuccess: (updated) => {
      qc.setQueryData(settingsKeys.all, updated);
      qc.invalidateQueries({ queryKey: ["voice"] });
    },
  });
}

export function useReindexMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrapApi(await apiClient.POST("/api/v1/reindex")),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["wiki"] });
      qc.invalidateQueries({ queryKey: ["lint"] });
    },
  });
}
