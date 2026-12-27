"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type ApiSchemas,
  type IngestJob,
  type paths,
  unwrapApi,
  uploadMultipart,
} from "@/api/client";

export const captureKeys = {
  jobs: ["capture", "jobs"] as const,
};

const ACTIVE_JOB_STATUSES = new Set(["pending", "planning", "compiling"]);

export type CaptureHistory = ApiSchemas["CaptureHistoryResponse"];
type HistoryQuery = NonNullable<paths["/api/v1/capture/history"]["get"]["parameters"]["query"]>;
export type HistoryState = NonNullable<HistoryQuery["state"]>;
export const HISTORY_PAGE_SIZE = 10;

export function useCaptureHistoryQuery(q: string, state: HistoryState, page: number) {
  const query = { q, state, limit: HISTORY_PAGE_SIZE, offset: (page - 1) * HISTORY_PAGE_SIZE };
  return useQuery({
    queryKey: [...captureKeys.jobs, "history", query],
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/capture/history", {
      params: { query },
    })),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => state.data?.processing ? 3_000 : 60_000,
    meta: { silentError: true },
  });
}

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
