"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { wikiKeys } from "@/features/wiki/queries";

import {
  apiClient,
  type ImportDouyinVideoPayload,
  type ImportWechatVideoPayload,
  type MediaVideoDetail,
  type MediaVideoItem,
  type OpenVideoFolderPayload,
  type WechatCandidateListResponse,
  unwrapApi,
  uploadMultipart,
} from "@/api/client";

export const videoKeys = {
  all: ["videos"] as const,
  list: (q: string) => ["videos", "list", q] as const,
  detail: (id: string) => ["videos", "detail", id] as const,
  wechatCandidates: ["videos", "wechat-candidates"] as const,
};

const BUSY_VIDEO_STATUSES = new Set(["downloading", "transcribing", "ingesting"]);

export function getVideoThumbUrl(id: string): string {
  return `/api/v1/videos/${encodeURIComponent(id)}/thumb`;
}

export function getVideoStreamUrl(id: string): string {
  return `/api/v1/videos/${encodeURIComponent(id)}/stream`;
}

export function getVideoDownloadUrl(id: string): string {
  return `/api/v1/videos/${encodeURIComponent(id)}/download`;
}

export function useVideosQuery(searchQuery: string) {
  const q = searchQuery.trim();
  return useQuery<MediaVideoItem[]>({
    queryKey: videoKeys.list(q),
    queryFn: async () =>
      unwrapApi(
        await apiClient.GET("/api/v1/videos", {
          params: { query: q ? { q } : undefined },
        })
      ),
    refetchInterval: (query) =>
      query.state.data?.some((v) => BUSY_VIDEO_STATUSES.has(v.status)) ? 3_000 : false,
  });
}

export function useVideoDetailQuery(videoId: string | null) {
  return useQuery<MediaVideoDetail>({
    queryKey: videoKeys.detail(videoId ?? ""),
    queryFn: async () =>
      unwrapApi(
        await apiClient.GET("/api/v1/videos/{video_id}", {
          params: { path: { video_id: videoId ?? "" } },
        })
      ),
    enabled: Boolean(videoId),
    refetchInterval: (query) =>
      query.state.data && BUSY_VIDEO_STATUSES.has(query.state.data.status) ? 3_000 : false,
  });
}

export function useWechatCandidatesQuery(enabled: boolean) {
  return useQuery<WechatCandidateListResponse>({
    queryKey: videoKeys.wechatCandidates,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/videos/wechat/candidates")),
    enabled,
    refetchInterval: enabled ? 5_000 : false,
  });
}

function useRefreshVideoLibrary() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: videoKeys.all });
    void qc.invalidateQueries({ queryKey: wikiKeys.overview });
  };
}

export function useImportWechatVideoMutation() {
  const refresh = useRefreshVideoLibrary();
  return useMutation({
    mutationFn: async (body: ImportWechatVideoPayload) =>
      unwrapApi(await apiClient.POST("/api/v1/videos/import/wechat", { body })),
    onSuccess: refresh,
  });
}

export function useImportDouyinVideoMutation() {
  const refresh = useRefreshVideoLibrary();
  return useMutation({
    mutationFn: async (body: ImportDouyinVideoPayload) =>
      unwrapApi(await apiClient.POST("/api/v1/videos/import/douyin", { body })),
    onSuccess: refresh,
  });
}

export function useOpenVideoFolderMutation() {
  return useMutation({
    mutationFn: async (body: OpenVideoFolderPayload = {}) =>
      unwrapApi(await apiClient.POST("/api/v1/videos/open-folder", { body })),
  });
}

export function useUploadVideoMutation() {
  const refresh = useRefreshVideoLibrary();
  return useMutation({
    mutationFn: async (payload: {
      file: File;
      title?: string;
      tags?: string;
      auto_transcribe?: boolean;
      auto_ingest?: boolean;
    }) => {
      const form = new FormData();
      form.append("file", payload.file);
      if (payload.title) form.append("title", payload.title);
      if (payload.tags) form.append("tags", payload.tags);
      const autoTranscribe = payload.auto_transcribe ?? true;
      form.append("auto_transcribe", String(autoTranscribe));
      form.append("auto_ingest", String(autoTranscribe ? (payload.auto_ingest ?? true) : false));
      return uploadMultipart<MediaVideoItem>("/api/v1/videos/upload", form);
    },
    onSuccess: refresh,
  });
}

export function useDeleteVideoMutation() {
  const refresh = useRefreshVideoLibrary();
  return useMutation({
    mutationFn: async (videoId: string) =>
      unwrapApi(
        await apiClient.DELETE("/api/v1/videos/{video_id}", {
          params: { path: { video_id: videoId } },
        })
      ),
    onSuccess: refresh,
  });
}

export function useRetranscribeVideoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { videoId: string; autoIngest?: boolean }) =>
      unwrapApi(
        await apiClient.POST("/api/v1/videos/{video_id}/retranscribe", {
          params: {
            path: { video_id: payload.videoId },
            query: { auto_ingest: payload.autoIngest ?? false },
          },
        })
      ),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: videoKeys.all });
      qc.invalidateQueries({ queryKey: videoKeys.detail(vars.videoId) });
    },
  });
}

export function useIngestVideoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (videoId: string) =>
      unwrapApi(
        await apiClient.POST("/api/v1/videos/{video_id}/ingest", {
          params: { path: { video_id: videoId } },
        })
      ),
    onSuccess: (_data, videoId) => {
      qc.invalidateQueries({ queryKey: videoKeys.all });
      qc.invalidateQueries({ queryKey: videoKeys.detail(videoId) });
      qc.invalidateQueries({ queryKey: ["capture", "jobs"] });
    },
  });
}
