"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiClient,
  type ConversationDetail,
  type ConversationSummary,
  unwrapApi,
} from "@/api/client";

export const conversationKeys = {
  all: ["conversations"] as const,
  detail: (id: string) => ["conversations", "detail", id] as const,
};

export function useConversationsQuery() {
  return useQuery<ConversationSummary[]>({
    queryKey: conversationKeys.all,
    queryFn: async () => unwrapApi(await apiClient.GET("/api/v1/conversations")),
  });
}

export function useConversationDetailQuery(conversationId: string | null) {
  return useQuery<ConversationDetail>({
    queryKey: conversationKeys.detail(conversationId ?? ""),
    queryFn: async () =>
      unwrapApi(
        await apiClient.GET("/api/v1/conversations/{conversation_id}", {
          params: { path: { conversation_id: conversationId ?? "" } },
        })
      ),
    enabled: Boolean(conversationId),
  });
}

export function useCreateConversationMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (title?: string) =>
      unwrapApi(
        await apiClient.POST("/api/v1/conversations", {
          body: { title: title ?? null },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: conversationKeys.all });
    },
  });
}

export function useDeleteConversationMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: string) =>
      unwrapApi(
        await apiClient.DELETE("/api/v1/conversations/{conversation_id}", {
          params: { path: { conversation_id: conversationId } },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: conversationKeys.all });
    },
  });
}

export function useWritebackQaMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { question: string; answer: string; title?: string }) =>
      unwrapApi(
        await apiClient.POST("/api/v1/ask/writeback", {
          body: {
            question: payload.question,
            answer: payload.answer,
            title: payload.title ?? null,
          },
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["capture", "jobs"] });
    },
  });
}
