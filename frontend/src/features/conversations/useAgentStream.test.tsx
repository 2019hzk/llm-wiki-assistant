import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiBusinessError, type PostSseOptions } from "@/api/sse";
import * as sseMod from "@/api/sse";
import { useAgentStream } from "@/features/conversations/useAgentStream";

function createWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: qc }, children);
  };
}

describe("useAgentStream", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reduces step, tool, text.delta, and run.done events into UI state", async () => {
    vi.spyOn(sseMod, "streamPostSse").mockImplementation(
      async (_url: string, _body: unknown, opts: PostSseOptions) => {
        opts.onEvent({ type: "agent.step", data: { step: 1, message: "正在检索目录" } });
        opts.onEvent({ type: "tool.start", data: { tool: "search_wiki", call_id: "c1" } });
        opts.onEvent({ type: "tool.end", data: { tool: "search_wiki", call_id: "c1", ok: true } });
        opts.onEvent({ type: "text.delta", data: { delta: "结论：" } });
        opts.onEvent({ type: "text.delta", data: { delta: "使用短事务。" } });
        opts.onEvent({
          type: "run.done",
          data: {
            citations: [{ path: "concepts/rag.md", title: "RAG" }],
            token_usage: { total_tokens: 320 },
          },
        });
      }
    );

    const onFinished = vi.fn();
    const { result } = renderHook(() => useAgentStream(), { wrapper: createWrapper() });

    await act(async () => {
      await result.current.startStream({
        question: "如何避免长事务？",
        conversationId: "conv-1",
        onFinished,
      });
    });

    expect(result.current.state.isStreaming).toBe(false);
    expect(result.current.state.error).toBeNull();
    expect(result.current.state.streamingAnswer).toBe("结论：使用短事务。");
    expect(result.current.state.tokenTotal).toBe(320);
    expect(result.current.state.citations).toEqual([{ path: "concepts/rag.md", title: "RAG" }]);
    expect(result.current.state.steps).toHaveLength(2);
    expect(result.current.state.steps.every((s) => s.done)).toBe(true);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("surfaces handshake ApiBusinessError cleanly without crashing", async () => {
    vi.spyOn(sseMod, "streamPostSse").mockRejectedValue(
      new ApiBusinessError(422, "VALIDATION_ERROR", "尚未配置 LLM API Key")
    );

    const { result } = renderHook(() => useAgentStream(), { wrapper: createWrapper() });

    await act(async () => {
      await result.current.startStream({
        question: "测试报错",
        conversationId: "conv-err",
      });
    });

    expect(result.current.state.isStreaming).toBe(false);
    expect(result.current.state.error).toBe("尚未配置 LLM API Key");
  });

  it("treats user stop() AbortError as graceful stop rather than error", async () => {
    vi.spyOn(sseMod, "streamPostSse").mockImplementation(
      async (_url: string, _body: unknown, opts: PostSseOptions) => {
        opts.onEvent({ type: "text.delta", data: { delta: "部分回复" } });
        throw new DOMException("User stopped", "AbortError");
      }
    );

    const { result } = renderHook(() => useAgentStream(), { wrapper: createWrapper() });

    await act(async () => {
      await result.current.startStream({
        question: "生成一半取消",
        conversationId: "conv-abort",
      });
    });

    expect(result.current.state.isStreaming).toBe(false);
    expect(result.current.state.error).toBeNull();
    expect(result.current.state.streamingAnswer).toBe("部分回复");
  });
});
