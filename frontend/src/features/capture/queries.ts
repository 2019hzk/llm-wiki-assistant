"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type IngestJob,
  unwrapApi,
  uploadMultipart,
} from "@/api/client";

export const captureKeys = {
  jobs: ["capture", "jobs"] as const,
};

const ACTIVE_JOB_STATUSES = new Set(["pending", "planning", "compiling"]);

export function hasRunningJobs(jobs: IngestJob[] | undefined): boolean {
  return Boolean(jobs?.some((j) => ACTIVE_JOB_STATUSES.has(j.status)));
}

export function useJobsQuery(options?: { silentError?: boolean }) {
  return useQuery<IngestJob[]>({
    queryKey: captureKeys.jobs,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/jobs")),
    refetchInterval: (query) => (hasRunningJobs(query.state.data) ? 3_000 : false),
    meta: { silentError: Boolean(options?.silentError) },
  });
}

export function useCaptureUrlMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { url: string; note?: string }) =>
      unwrapApi(
        await apiClient.POST("/api/v1/capture/url", {
          body: { url: payload.url, note: payload.note ?? null },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: captureKeys.jobs });
    },
  });
}

export function useCaptureNoteMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { title: string; content: string }) =>
      unwrapApi(await apiClient.POST("/api/v1/capture/note", { body: payload })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: captureKeys.jobs });
    },
  });
}

export function useCaptureFileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return uploadMultipart<IngestJob>("/api/v1/capture/file", form);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: captureKeys.jobs });
    },
  });
}

export function useRetryJobMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) =>
      unwrapApi(
        await apiClient.POST("/api/v1/jobs/{job_id}/retry", {
          params: { path: { job_id: jobId } },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: captureKeys.jobs });
    },
  });
}
