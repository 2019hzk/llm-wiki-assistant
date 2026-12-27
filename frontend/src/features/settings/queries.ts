"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type HealthResponse,
  type paths,
  type RuntimeSettings,
  type SettingsUpdatePayload,
  unwrapApi,
} from "@/api/client";

export const settingsKeys = {
  all: ["settings"] as const,
  storage: ["settings", "storage"] as const,
  health: ["health", "ready"] as const,
};

type TestKind = paths["/api/v1/settings/test/{kind}"]["post"]["parameters"]["path"]["kind"];
type FolderKind = paths["/api/v1/settings/open/{kind}"]["post"]["parameters"]["path"]["kind"];

export function useTestConnection() {
  return useMutation({
    mutationFn: async (kind: TestKind) =>
      unwrapApi(await apiClient.POST("/api/v1/settings/test/{kind}", { params: { path: { kind } } })),
    meta: { silentError: true },
  });
}

export function useStorageUsageQuery() {
  return useQuery({
    queryKey: settingsKeys.storage,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/settings/storage")),
    staleTime: 60_000,
    meta: { silentError: true },
  });
}

export function useOpenSettingsFolder() {
  return useMutation({
    mutationFn: async (kind: FolderKind) =>
      unwrapApi(await apiClient.POST("/api/v1/settings/open/{kind}", { params: { path: { kind } } })),
    meta: { silentError: true },
  });
}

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
    onSuccess: (updated, changes) => {
      qc.setQueryData(settingsKeys.all, updated);
      qc.invalidateQueries({ queryKey: ["voice"] });
      if (changes.vault_path || changes.video_save_dir) {
        qc.invalidateQueries({ queryKey: settingsKeys.storage });
      }
      if (changes.vault_path) {
        qc.invalidateQueries({ queryKey: ["wiki"] });
        qc.invalidateQueries({ queryKey: ["history"] });
      }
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
