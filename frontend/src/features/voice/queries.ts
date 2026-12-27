"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type CustomBgmResult,
  type WelcomeGuide,
  unwrapApi,
  uploadMultipart,
} from "@/api/client";

export const voiceKeys = {
  welcome: ["voice", "welcome"] as const,
};

export function useWelcomeGuideQuery() {
  return useQuery<WelcomeGuide>({
    queryKey: voiceKeys.welcome,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/voice/welcome")),
    staleTime: 60_000,
    meta: { silentError: true },
  });
}

export function useUploadCustomBgmMutation() {
  const qc = useQueryClient();
  return useMutation<CustomBgmResult, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append("file", file);
      return uploadMultipart<CustomBgmResult>("/api/v1/voice/welcome/bgm", form);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: voiceKeys.welcome });
    },
  });
}

export function useDeleteCustomBgmMutation() {
  const qc = useQueryClient();
  return useMutation<CustomBgmResult, Error, void>({
    mutationFn: async () => unwrapApi(await apiClient.DELETE("/api/v1/voice/welcome/bgm")),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: voiceKeys.welcome });
    },
  });
}
