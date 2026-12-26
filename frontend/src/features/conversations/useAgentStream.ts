"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import type { AskCitation } from "@/api/client";
import { type AgentStreamEnvelope, ApiBusinessError, streamPostSse } from "@/api/sse";
import { conversationKeys } from "@/features/conversations/queries";

export interface StreamStepItem {
  id: string;
  kind: "step" | "tool";
  label: string;
  done: boolean;
  ok?: boolean;
}

export interface AgentStreamState {
  isStreaming: boolean;
  pendingQuestion: string;
  streamingAnswer: string;
  steps: StreamStepItem[];
  citations: AskCitation[];
  tokenTotal: number;
  error: string | null;
}

const TOOL_LABELS: Record<string, string> = {
  read_wiki_index: "读取知识库全库目录",
  search_wiki: "混合检索相关页面",
  read_wiki_page: "阅读知识库页面正文",
  get_page_backlinks: "查询反向双链引用",
};

export function useAgentStream() {
  const qc = useQueryClient();
  const abortRef = useRef<AbortController | null>(null);
  const [state, setState] = useState<AgentStreamState>({
    isStreaming: false,
    pendingQuestion: "",
    streamingAnswer: "",
    steps: [],
    citations: [],
    tokenTotal: 0,
    error: null,
  });

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const resetStream = useCallback(() => {
    setState({
      isStreaming: false,
      pendingQuestion: "",
      streamingAnswer: "",
      steps: [],
      citations: [],
      tokenTotal: 0,
      error: null,
    });
  }, []);

  const startStream = useCallback(
    async (params: {
      question: string;
      conversationId: string;
      onFinished?: () => void;
    }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setState({
        isStreaming: true,
        pendingQuestion: params.question,
        streamingAnswer: "",
        steps: [],
        citations: [],
        tokenTotal: 0,
        error: null,
      });

      const handleEvent = (ev: AgentStreamEnvelope) => {
        if (ev.type === "agent.step") {
          const msg = String(ev.data.message ?? "正在思考与检索...");
          const stepNum = String(ev.data.step ?? Date.now());
          setState((prev) => ({
            ...prev,
            steps: [
              ...prev.steps.map((s) => (s.kind === "step" ? { ...s, done: true } : s)),
              { id: `step_${stepNum}`, kind: "step", label: msg, done: false },
            ],
          }));
          return;
        }
        if (ev.type === "tool.start") {
          const tool = String(ev.data.tool ?? "tool");
          const callId = String(ev.data.call_id ?? `${tool}_${Date.now()}`);
          const label = TOOL_LABELS[tool] ?? `调用工具 ${tool}`;
          setState((prev) => ({
            ...prev,
            steps: [...prev.steps, { id: callId, kind: "tool", label, done: false }],
          }));
          return;
        }
        if (ev.type === "tool.end") {
          const callId = String(ev.data.call_id ?? "");
          const ok = Boolean(ev.data.ok ?? true);
          setState((prev) => ({
            ...prev,
            steps: prev.steps.map((s) => (s.id === callId ? { ...s, done: true, ok } : s)),
          }));
          return;
        }
        if (ev.type === "text.delta") {
          const delta = String(ev.data.delta ?? "");
          if (delta) {
            setState((prev) => ({
              ...prev,
              streamingAnswer: prev.streamingAnswer + delta,
            }));
          }
          return;
        }
        if (ev.type === "run.done") {
          const citations = Array.isArray(ev.data.citations)
            ? (ev.data.citations as AskCitation[])
            : [];
          const usage = ev.data.token_usage as { total_tokens?: number } | undefined;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            steps: prev.steps.map((s) => ({ ...s, done: true })),
            citations,
            tokenTotal: usage?.total_tokens ?? prev.tokenTotal,
          }));
          return;
        }
        if (ev.type === "run.error") {
          const msg = String(ev.data.message ?? "流式生成发生错误");
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            error: msg,
          }));
        }
      };

      try {
        await streamPostSse(
          "/api/v1/ask/stream",
          {
            question: params.question,
            conversation_id: params.conversationId,
          },
          { signal: controller.signal, onEvent: handleEvent }
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            steps: prev.steps.map((s) => ({ ...s, done: true })),
          }));
        } else {
          const msg =
            err instanceof ApiBusinessError || err instanceof Error ? err.message : String(err);
          setState((prev) => ({ ...prev, isStreaming: false, error: msg }));
        }
      } finally {
        abortRef.current = null;
        await qc.invalidateQueries({ queryKey: conversationKeys.detail(params.conversationId) });
        await qc.invalidateQueries({ queryKey: conversationKeys.all });
        params.onFinished?.();
      }
    },
    [qc]
  );

  return { state, startStream, stop, resetStream };
}
