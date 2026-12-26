"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BookOpen,
  BookmarkPlus,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  Send,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";

import type { AskCitation } from "@/api/client";
import { MarkdownView } from "@/components/MarkdownView";
import {
  useConversationDetailQuery,
  useConversationsQuery,
  useCreateConversationMutation,
  useDeleteConversationMutation,
  useWritebackQaMutation,
} from "@/features/conversations/queries";
import { useAgentStream } from "@/features/conversations/useAgentStream";

const SAMPLE_QUESTIONS = [
  "总结一下我知识库里目前已沉淀的核心概念和它们的关系",
  "结合我的历史笔记，梳理一套最关键的方法论清单",
  "我之前记录的资料中，有哪些值得进一步深入研究的空白点？",
];

export default function AskPage() {
  const router = useRouter();
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [writtenBackIds, setWrittenBackIds] = useState<Set<string>>(new Set());
  const [writingId, setWritingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const { data: conversations = [] } = useConversationsQuery();
  const activeConvId = selectedConvId ?? conversations[0]?.id ?? null;
  const { data: conversationDetail } = useConversationDetailQuery(activeConvId);

  const createConversation = useCreateConversationMutation();
  const deleteConversation = useDeleteConversationMutation();
  const writebackQa = useWritebackQaMutation();
  const { state: streamState, startStream, stop, resetStream } = useAgentStream();

  useEffect(() => {
    if (!selectedConvId && conversations[0]?.id) {
      setSelectedConvId(conversations[0].id);
    }
  }, [conversations, selectedConvId]);

  const handleNewConversation = async () => {
    if (streamState.isStreaming) stop();
    resetStream();
    setLocalError(null);
    const created = await createConversation.mutateAsync("新对话");
    setSelectedConvId(created.id);
  };

  const handleDeleteConversation = async (id: string) => {
    if (streamState.isStreaming && activeConvId === id) stop();
    await deleteConversation.mutateAsync(id);
    if (selectedConvId === id) {
      setSelectedConvId(null);
      resetStream();
    }
  };

  const handleAsk = async (qOverride?: string) => {
    const q = (qOverride ?? input).trim();
    if (!q || streamState.isStreaming) return;
    setLocalError(null);
    setInput("");

    let convId = activeConvId;
    if (!convId) {
      const created = await createConversation.mutateAsync(q.slice(0, 40));
      convId = created.id;
      setSelectedConvId(convId);
    }
    await startStream({
      question: q,
      conversationId: convId,
      onFinished: () => {
        resetStream();
      },
    });
  };

  const handleWriteback = async (msgId: string, question: string, answer: string) => {
    if (writtenBackIds.has(msgId) || writingId === msgId) return;
    setWritingId(msgId);
    setLocalError(null);
    try {
      await writebackQa.mutateAsync({ question: question || "知识问答沉淀", answer });
      setWrittenBackIds((prev) => new Set(prev).add(msgId));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setWritingId(null);
    }
  };

  const persistedMessages = conversationDetail?.messages ?? [];

  return (
    <div className="h-screen flex overflow-hidden">
      {/* Left: Persisted Conversations Sidebar */}
      <aside className="w-[260px] shrink-0 bg-[#040d14]/65 backdrop-blur-xl border-r border-emerald-400/18 flex flex-col">
        <div className="p-4 border-b border-emerald-400/15 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-emerald-300/90">
            Conversations
          </div>
          <button
            type="button"
            onClick={handleNewConversation}
            disabled={createConversation.isPending}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400/90 to-cyan-400/90 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-xs font-semibold shadow-lg transition-all cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            新建问答会话
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {conversations.length === 0 ? (
            <div className="text-xs text-slate-400 text-center py-8 px-2">
              暂无历史会话，直接提问将自动创建。
            </div>
          ) : (
            conversations.map((conv) => {
              const active = conv.id === activeConvId;
              return (
                <div
                  key={conv.id}
                  onClick={() => {
                    if (streamState.isStreaming) stop();
                    resetStream();
                    setSelectedConvId(conv.id);
                  }}
                  className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                    active
                      ? "bg-emerald-500/20 border-emerald-400/45 text-white font-semibold"
                      : "bg-[#08151f]/55 border-transparent text-slate-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <span className="truncate flex-1">{conv.title}</span>
                  <button
                    type="button"
                    aria-label="删除会话"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteConversation(conv.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-300 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Streaming Q&A Workspace */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto px-8 pt-10 pb-8">
          <div className="max-w-4xl mx-auto space-y-5">
            <header className="holo-card rounded-2xl px-7 py-5 flex items-center justify-between gap-4">
              <div>
                <div className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.2em] text-emerald-300 mb-1">
                  POST SSE Native Agent · Hybrid Retrieval
                </div>
                <h1 className="font-editorial text-[26px] font-semibold tracking-tight text-white">
                  知识库流式问答
                </h1>
                <p className="text-[13.5px] text-slate-200 mt-1">
                  自主检索 Wiki 目录与混合索引，实时展示思考步骤与工具调用；高价值洞察支持一键反哺知识库。
                </p>
              </div>
            </header>

            {persistedMessages.length === 0 && !streamState.isStreaming ? (
              <div className="holo-card rounded-2xl p-8 text-center space-y-5">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center mx-auto">
                  <MessageSquareText className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">向你的第二大脑提问</h2>
                  <p className="text-[13.5px] text-slate-300 mt-1">
                    会话自动持久化至 PostgreSQL，刷新页面不丢失，随时可切回左侧历史对话继续追问。
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row flex-wrap justify-center gap-2.5 pt-1">
                  {SAMPLE_QUESTIONS.map((sq) => (
                    <button
                      key={sq}
                      type="button"
                      onClick={() => handleAsk(sq)}
                      className="px-3.5 py-2 rounded-xl bg-[#040e1a]/75 hover:bg-emerald-500/20 border border-sky-200/25 hover:border-emerald-300/45 text-xs text-slate-200 hover:text-white transition-all cursor-pointer"
                    >
                      {sq}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {persistedMessages.map((msg, idx) => {
                  const prevUser =
                    msg.role === "assistant" && idx > 0 ? persistedMessages[idx - 1]?.content : "";
                  const citations: AskCitation[] = msg.citations ?? [];
                  const totalTokens =
                    typeof msg.token_usage?.total_tokens === "number"
                      ? msg.token_usage.total_tokens
                      : 0;
                  const isWritten = writtenBackIds.has(msg.id);
                  const isWriting = writingId === msg.id;

                  return (
                    <div
                      key={msg.id}
                      className={`holo-card rounded-2xl p-6 ${
                        msg.role === "user"
                          ? "border-cyan-300/35 bg-[#072038]/75"
                          : "border-emerald-300/30"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-3">
                        <span
                          className={`text-xs font-mono font-semibold uppercase tracking-wider ${
                            msg.role === "user" ? "text-cyan-300" : "text-emerald-300"
                          }`}
                        >
                          {msg.role === "user"
                            ? "You · 提问"
                            : msg.status === "cancelled"
                              ? "LLM Wiki · 已手动中止"
                              : "LLM Wiki · 基于知识库回答"}
                        </span>

                        {msg.role === "assistant" && msg.content.trim() && (
                          <div className="flex items-center gap-2.5">
                            {totalTokens > 0 && (
                              <span className="text-[11.5px] font-mono text-slate-400">
                                {totalTokens.toLocaleString()} tokens
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isWritten || isWriting}
                              onClick={() => handleWriteback(msg.id, prevUser ?? "", msg.content)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                                isWritten
                                  ? "bg-emerald-500/25 border border-emerald-400/45 text-emerald-200"
                                  : "bg-amber-500/20 hover:bg-amber-500/30 border border-amber-300/45 text-amber-100"
                              }`}
                            >
                              {isWriting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isWritten ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                              ) : (
                                <BookmarkPlus className="w-3.5 h-3.5 text-amber-300" />
                              )}
                              {isWritten ? "已加入沉淀队列" : "一键沉淀回 Wiki"}
                            </button>
                          </div>
                        )}
                      </div>

                      {msg.role === "user" ? (
                        <p className="text-[15px] text-white leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                        </p>
                      ) : (
                        <div className="space-y-4">
                          <MarkdownView
                            content={msg.content || "（本次生成在输出正文前已中止）"}
                            onNavigateWiki={(p) => router.push(`/wiki?path=${encodeURIComponent(p)}`)}
                          />
                          {citations.length > 0 && (
                            <div className="pt-3 border-t border-sky-200/15">
                              <div className="text-[11.5px] text-slate-400 mb-2 flex items-center gap-1.5">
                                <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                                本次检索参考的 Wiki 页面：
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {citations.map((c) => (
                                  <Link
                                    key={c.path}
                                    href={`/wiki?path=${encodeURIComponent(c.path)}`}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs text-emerald-200 transition-colors"
                                  >
                                    <span>{c.title}</span>
                                    <span className="font-mono text-[10.5px] text-emerald-300/70">
                                      {c.path}
                                    </span>
                                  </Link>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Active Streaming Turn */}
                {streamState.isStreaming && (
                  <>
                    <div className="holo-card rounded-2xl p-6 border-cyan-300/35 bg-[#072038]/75">
                      <div className="text-xs font-mono font-semibold uppercase tracking-wider text-cyan-300 mb-3">
                        You · 提问
                      </div>
                      <p className="text-[15px] text-white leading-relaxed whitespace-pre-wrap">
                        {streamState.pendingQuestion}
                      </p>
                    </div>

                    <div className="holo-card rounded-2xl p-6 border-emerald-300/40 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          LLM Wiki · 流式推理中
                        </span>
                      </div>

                      {streamState.steps.length > 0 && (
                        <div className="rounded-xl bg-[#040e1a]/75 border border-sky-200/15 p-3.5 space-y-1.5">
                          {streamState.steps.map((s) => (
                            <div
                              key={s.id}
                              className="flex items-center gap-2 text-xs text-slate-200"
                            >
                              {s.done ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : s.kind === "tool" ? (
                                <Wrench className="w-3.5 h-3.5 text-cyan-300 animate-pulse shrink-0" />
                              ) : (
                                <Loader2 className="w-3.5 h-3.5 text-emerald-300 animate-spin shrink-0" />
                              )}
                              <span className={s.done ? "text-slate-400" : "text-emerald-200"}>
                                {s.label}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {streamState.streamingAnswer && (
                        <MarkdownView
                          content={streamState.streamingAnswer}
                          onNavigateWiki={(p) => router.push(`/wiki?path=${encodeURIComponent(p)}`)}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {(localError || streamState.error) && (
              <div className="text-xs text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-xl px-4 py-3">
                {localError || streamState.error}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Sticky Composer with Stop Button */}
        <div className="px-8 pb-6 pt-2 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="max-w-4xl mx-auto holo-card rounded-2xl p-4 flex items-end gap-3"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleAsk();
                }
              }}
              placeholder="输入你想问知识库的问题...（Enter 发送，Shift + Enter 换行）"
              className="holo-input flex-1 px-4 py-2.5 text-[14.5px] rounded-xl resize-none"
            />
            {streamState.isStreaming ? (
              <button
                type="button"
                onClick={stop}
                className="shrink-0 inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-rose-500/85 hover:bg-rose-400 text-white text-sm font-semibold shadow-lg transition-all cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                停止生成
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="shrink-0 inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-sm font-semibold shadow-[0_0_20px_rgba(16,185,129,0.35)] disabled:opacity-50 transition-all cursor-pointer"
              >
                <Send className="w-4 h-4" />
                提问
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
