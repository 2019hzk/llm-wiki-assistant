"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileText,
  Globe,
  Loader2,
  RefreshCw,
  Send,
  Upload,
  XCircle,
} from "lucide-react";

import {
  useCaptureFileMutation,
  useCaptureNoteMutation,
  useCaptureUrlMutation,
  useJobsQuery,
  useRetryJobMutation,
} from "@/features/capture/queries";

type CaptureTab = "url" | "note" | "file";

const STATUS_MAP: Record<string, { label: string; style: string }> = {
  pending: {
    label: "排队中",
    style: "bg-slate-800/80 text-slate-300 border-slate-600/50",
  },
  planning: {
    label: "Stage 1 · 规划目录",
    style: "bg-cyan-500/15 text-cyan-300 border-cyan-400/35",
  },
  compiling: {
    label: "Stage 2 · 并发编译",
    style: "bg-emerald-500/15 text-emerald-300 border-emerald-400/35",
  },
  done: {
    label: "已沉淀",
    style: "bg-emerald-500/18 text-emerald-300 border-emerald-400/35",
  },
  failed: {
    label: "失败",
    style: "bg-rose-500/15 text-rose-300 border-rose-400/35",
  },
};

export default function InboxPage() {
  const [tab, setTab] = useState<CaptureTab>("url");
  const [url, setUrl] = useState("");
  const [urlNote, setUrlNote] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: jobs = [], isLoading: loadingJobs, refetch } = useJobsQuery();
  const captureUrl = useCaptureUrlMutation();
  const captureNote = useCaptureNoteMutation();
  const captureFile = useCaptureFileMutation();
  const retryJob = useRetryJobMutation();

  const submitting = captureUrl.isPending || captureNote.isPending || captureFile.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (tab === "url") {
        if (!url.trim()) throw new Error("请输入网页链接");
        await captureUrl.mutateAsync({ url: url.trim(), note: urlNote.trim() || undefined });
        setUrl("");
        setUrlNote("");
      } else if (tab === "note") {
        if (!noteContent.trim()) throw new Error("请输入笔记内容");
        await captureNote.mutateAsync({ title: noteTitle.trim(), content: noteContent.trim() });
        setNoteTitle("");
        setNoteContent("");
      } else {
        if (!selectedFile) throw new Error("请选择 .pdf、.md 或 .txt 文件");
        await captureFile.mutateAsync(selectedFile);
        setSelectedFile(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const doneCount = jobs.filter((j) => j.status === "done").length;

  return (
    <div className="max-w-4xl mx-auto px-8 pt-40 lg:pt-44 pb-12 space-y-5">
      <header className="holo-card rounded-2xl px-7 py-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.2em] text-emerald-300 mb-1">
            Nature &amp; Neural Ingestion
          </div>
          <h1 className="font-editorial text-[28px] font-semibold tracking-tight text-white">
            采集箱
          </h1>
          <p className="text-[14px] text-slate-200 mt-1">
            归档原始素材至{" "}
            <code className="text-xs font-mono bg-emerald-500/25 text-emerald-200 border border-emerald-300/40 px-1.5 py-0.5 rounded">
              raw/
            </code>
            ，由两阶段引擎自动规划并增量编织进你的知识星图。
          </p>
        </div>

        <div className="hidden sm:flex items-center gap-6 text-right shrink-0">
          <div>
            <div className="text-2xl font-bold font-mono text-emerald-300">{doneCount}</div>
            <div className="text-[12.5px] text-slate-300">已沉淀</div>
          </div>
          <div className="h-8 w-px bg-sky-200/20" />
          <div>
            <div className="text-2xl font-bold font-mono text-white">{jobs.length}</div>
            <div className="text-[12.5px] text-slate-300">总记录</div>
          </div>
        </div>
      </header>

      <section className="holo-card rounded-2xl p-6 space-y-5">
        <div className="inline-flex p-1 rounded-xl bg-[#040c12]/80 border border-emerald-400/15">
          {[
            { id: "url" as const, label: "网页链接", icon: Globe },
            { id: "note" as const, label: "随手记 / 文本", icon: FileText },
            { id: "file" as const, label: "导入文档", icon: Upload },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-[13px] font-medium transition-all cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-emerald-500/25 to-cyan-500/15 text-emerald-200 border border-emerald-400/35 shadow-[0_0_16px_rgba(16,185,129,0.18)]"
                    : "text-slate-400 border border-transparent hover:text-slate-200"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-emerald-300" : "text-slate-500"}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === "url" && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  文章或网页地址
                </label>
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/article"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  沉淀侧重点（可选）
                </label>
                <input
                  type="text"
                  value={urlNote}
                  onChange={(e) => setUrlNote(e.target.value)}
                  placeholder="例如：重点提炼核心论点与架构权衡"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>
            </>
          )}

          {tab === "note" && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  标题（可选）
                </label>
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="例如：读书摘录或技术思考"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  正文内容（支持 Markdown）
                </label>
                <textarea
                  rows={6}
                  required
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="写下你的想法、摘录或笔记..."
                  className="holo-input w-full px-4 py-3 text-sm rounded-xl font-mono leading-relaxed"
                />
              </div>
            </>
          )}

          {tab === "file" && (
            <label className="block border border-dashed border-emerald-400/35 hover:border-emerald-400/70 rounded-xl p-8 text-center bg-[#040c12]/60 hover:bg-emerald-500/10 transition-all cursor-pointer">
              <Upload className="w-6 h-6 text-emerald-400 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-100">
                {selectedFile ? selectedFile.name : "点击选择本地 .pdf / .md / .txt 文件"}
              </div>
              <div className="text-xs text-slate-400 mt-1">
                PDF 将自动按页提取正文，归档至 raw/ 目录并编译沉淀
              </div>
              <input
                type="file"
                accept=".pdf,.md,.txt,.markdown"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
          )}

          {error && (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-xl px-4 py-3">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-400">
              编译完成后自动生成 Git 提交记录，可随时审查或回滚
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-[13.5px] font-semibold shadow-[0_0_24px_rgba(16,185,129,0.38)] disabled:opacity-60 transition-all cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              采集并沉淀
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <div className="holo-card rounded-xl px-5 py-3 flex items-center justify-between">
          <h2 className="text-[14.5px] font-semibold text-white">最近编译记录</h2>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 text-[13px] text-emerald-300 hover:text-emerald-200 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>

        {loadingJobs ? (
          <div className="text-sm text-slate-400 py-10 text-center">加载中...</div>
        ) : jobs.length === 0 ? (
          <div className="holo-card rounded-2xl p-10 text-center">
            <p className="text-sm font-medium text-slate-200">暂无采集记录</p>
            <p className="text-xs text-slate-400 mt-1">
              从上方输入链接或笔记，开始点亮你的第一颗知识星图节点。
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => {
              const badge = STATUS_MAP[job.status] ?? {
                label: job.status,
                style: "bg-slate-800 text-slate-300 border-slate-700",
              };
              const isRunning =
                job.status === "pending" ||
                job.status === "planning" ||
                job.status === "compiling";
              const totalTokens =
                typeof job.token_usage?.total_tokens === "number"
                  ? job.token_usage.total_tokens
                  : 0;
              const planSummary =
                typeof job.plan_json?.summary === "string" ? job.plan_json.summary : null;
              const touchedPages = job.touched_pages ?? [];

              return (
                <article
                  key={job.id}
                  className="holo-card hover:border-emerald-400/40 rounded-2xl p-5 transition-colors space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="font-semibold text-[14.5px] text-white truncate">
                          {job.title || job.raw_path}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${badge.style}`}
                        >
                          {isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                          {job.status === "done" && <CheckCircle2 className="w-3 h-3" />}
                          {job.status === "failed" && <XCircle className="w-3 h-3" />}
                          {job.stage_detail || badge.label}
                        </span>
                      </div>

                      <div className="text-xs text-slate-400 flex items-center gap-3 flex-wrap">
                        <Link
                          href={`/wiki?path=${encodeURIComponent(job.raw_path)}`}
                          className="font-mono text-amber-300/90 hover:text-amber-200 hover:underline"
                        >
                          {job.raw_path}
                        </Link>
                        {job.created_at && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {new Date(job.created_at).toLocaleString("zh-CN")}
                          </span>
                        )}
                        {totalTokens > 0 && (
                          <span className="font-mono text-cyan-300/80">
                            {totalTokens.toLocaleString()} tokens
                          </span>
                        )}
                      </div>
                    </div>

                    {job.status === "failed" && (
                      <button
                        type="button"
                        onClick={() => retryJob.mutate(job.id)}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        重试
                      </button>
                    )}
                  </div>

                  {planSummary && (
                    <p className="text-[13px] text-slate-300 bg-[#040c12]/70 rounded-xl px-3.5 py-2.5 border border-emerald-400/15">
                      {planSummary}
                    </p>
                  )}

                  {job.error_message && (
                    <p className="text-xs text-rose-300 bg-rose-950/60 rounded-xl px-3.5 py-2.5 border border-rose-500/35">
                      {job.error_message}
                    </p>
                  )}

                  {touchedPages.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <span className="text-xs text-slate-400">已更新：</span>
                      {touchedPages.map((p) => (
                        <Link
                          key={p}
                          href={`/wiki?path=${encodeURIComponent(p)}`}
                          className="text-xs font-mono px-2.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-400/30 transition-colors"
                        >
                          {p}
                        </Link>
                      ))}
                      {job.commit_hash && (
                        <Link
                          href={`/review?commit=${job.commit_hash}`}
                          className="inline-flex items-center gap-1 text-xs font-mono text-cyan-300 hover:text-cyan-200 ml-auto transition-colors"
                        >
                          Diff {job.commit_hash.slice(0, 7)}
                          <ArrowUpRight className="w-3 h-3" />
                        </Link>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
