"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type WikiGraphResponse,
  type WikiPageDetail,
  type WikiSearchHit,
  type WikiTreeResponse,
  unwrapApi,
} from "@/api/client";

export const wikiKeys = {
  all: ["wiki"] as const,
  overview: ["wiki", "overview"] as const,
  tree: ["wiki", "tree"] as const,
  page: (path: string) => ["wiki", "page", path] as const,
  graph: ["wiki", "graph"] as const,
  search: (q: string) => ["wiki", "search", q] as const,
};

export function useWikiOverviewQuery() {
  return useQuery({
    queryKey: wikiKeys.overview,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/wiki/overview")),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    meta: { silentError: true },
  });
}

export function useWikiTreeQuery() {
  return useQuery<WikiTreeResponse>({
    queryKey: wikiKeys.tree,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/wiki/tree")),
  });
}

export function useWikiPageQuery(path: string) {
  return useQuery<WikiPageDetail>({
    queryKey: wikiKeys.page(path),
    queryFn: async () =>
      unwrapApi(
        await apiClient.GET("/api/v1/wiki/page", {
          params: { query: { path } },
        })
      ),
    enabled: Boolean(path),
  });
}

export function useWikiGraphQuery() {
  return useQuery<WikiGraphResponse>({
    queryKey: wikiKeys.graph,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/wiki/graph")),
  });
}

export function useWikiSearchQuery(query: string) {
  const trimmed = query.trim();
  return useQuery<WikiSearchHit[]>({
    queryKey: wikiKeys.search(trimmed),
    queryFn: async () => {
      const res = unwrapApi(
        await apiClient.GET("/api/v1/search", {
          params: { query: { q: trimmed } },
        })
      );
      return res.results;
    },
    enabled: trimmed.length > 0,
  });
}

export function useUpdateWikiPageMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { path: string; content: string; commit_message?: string }) =>
      unwrapApi(
        await apiClient.PUT("/api/v1/wiki/page", {
          body: {
            path: payload.path,
            content: payload.content,
            commit_message: payload.commit_message ?? null,
          },
        })
      ),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: wikiKeys.page(vars.path) });
      qc.invalidateQueries({ queryKey: wikiKeys.tree });
      qc.invalidateQueries({ queryKey: wikiKeys.graph });
      qc.invalidateQueries({ queryKey: wikiKeys.overview });
      qc.invalidateQueries({ queryKey: ["history"] });
    },
  });
}
