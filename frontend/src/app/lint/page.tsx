"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  Link2Off,
  Loader2,
  ShieldCheck,
  Sparkles,
  Unlink,
} from "lucide-react";

import { useLatestLintQuery, useRunLintMutation } from "@/features/lint/queries";

export default function LintPage() {
  const { data: report, isLoading: loading } = useLatestLintQuery();
  const runLint = useRunLintMutation();
  const [activeMode, setActiveMode] = useState<"ai" | "quick" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async (useAi: boolean) => {
    setError(null);
    setActiveMode(useAi ? "ai" : "quick");
    try {
      await runLint.mutateAsync(useAi);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActiveMode(null);
    }
  };

  const runningQuick = runLint.isPending && activeMode === "quick";
  const runningAi = runLint.isPending && activeMode === "ai";
  const score = report?.health_score ?? 100;
  const scoreColor =
    score >= 85 ? "text-emerald-300" : score >= 60 ? "text-amber-300" : "text-rose-300";

  const aiFindings = report?.ai_findings ?? [];
  const brokenLinks = report?.broken_links ?? [];
  const orphanPages = report?.orphan_pages ?? [];
  const ungroundedPages = report?.ungrounded_pages ?? [];

  return (
    <div className="max-w-5xl mx-auto px-8 pt-40 lg:pt-44 pb-12 space-y-6">
      <header className="holo-card rounded-2xl px-7 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.2em] text-emerald-300 mb-1">
            LLM Wiki Health &amp; Lint
          </div>
          <h1 className="font-editorial text-[28px] font-semibold tracking-tight text-white">
            知识库健康巡检
          </h1>
          <p className="text-[14px] text-slate-200 mt-1">
            定期排查断链、孤立页面、缺溯源词条，并调用 AI 检测跨页观点冲突与重复概念。
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={runLint.isPending}
            onClick={() => handleRun(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-sky-200/30 bg-[#051526]/80 hover:bg-[#08223d] text-xs font-semibold text-sky-100 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {runningQuick ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-sky-300" />
            )}
            快速结构巡检
          </button>

          <button
            type="button"
            disabled={runLint.isPending}
            onClick={() => handleRun(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-xs font-semibold shadow-[0_0_20px_rgba(16,185,129,0.3)] disabled:opacity-50 transition-all cursor-pointer"
          >
            {runningAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            深度 AI 冲突巡检
          </button>
        </div>
      </header>

      {error && (
        <div className="text-xs text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {loading ? (
        <div className="holo-card rounded-2xl p-10 text-center text-sm text-slate-300">
          正在扫描知识库健康度...
        </div>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="holo-card rounded-2xl p-5">
              <div className="text-xs text-slate-400">健康评分</div>
              <div className={`text-3xl font-bold font-mono mt-1 ${scoreColor}`}>{score}</div>
              <div className="text-[11px] text-slate-400 mt-1">
                {report.total_pages} 页 · {report.total_links} 双链
              </div>
            </div>

            <div className="holo-card rounded-2xl p-5">
              <div className="text-xs text-slate-400">AI 语义发现</div>
              <div className="text-3xl font-bold font-mono mt-1 text-amber-300">
                {aiFindings.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">冲突 / 重复 / 缺口</div>
            </div>

            <div className="holo-card rounded-2xl p-5">
              <div className="text-xs text-slate-400">断链 / 缺失词条</div>
              <div className="text-3xl font-bold font-mono mt-1 text-rose-300">
                {brokenLinks.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">引用但尚未建页</div>
            </div>

            <div className="holo-card rounded-2xl p-5">
              <div className="text-xs text-slate-400">孤立 / 缺溯源页</div>
              <div className="text-3xl font-bold font-mono mt-1 text-cyan-300">
                {orphanPages.length + ungroundedPages.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                孤立 {orphanPages.length} · 无源 {ungroundedPages.length}
              </div>
            </div>
          </div>

          {report.ai_note && (
            <div className="text-xs px-4 py-3 rounded-xl bg-sky-950/70 border border-sky-400/30 text-sky-200">
              {report.ai_note}
            </div>
          )}

          <section className="holo-card rounded-2xl p-6 space-y-4">
            <h2 className="text-[15.5px] font-semibold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-300" />
              AI 深度语义巡检发现 ({aiFindings.length})
            </h2>
            {aiFindings.length === 0 ? (
              <div className="text-[13.5px] text-slate-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                暂未发现明显的跨页观点冲突或重复概念。
              </div>
            ) : (
              <div className="space-y-3">
                {aiFindings.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl bg-[#040e1a]/75 border border-amber-300/30 p-4 space-y-2"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                      <span className="font-semibold text-sm text-white">{item.title}</span>
                      <span className="text-[11px] font-mono uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30">
                        {item.type} · {item.severity}
                      </span>
                    </div>
                    <p className="text-[13px] text-slate-300 leading-relaxed">{item.detail}</p>
                    {item.pages && item.pages.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {item.pages.map((p) => (
                          <Link
                            key={p}
                            href={`/wiki?path=${encodeURIComponent(p)}`}
                            className="text-xs font-mono px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-500/25"
                          >
                            {p}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="holo-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Link2Off className="w-4 h-4 text-rose-400" />
                断链 / 缺失词条 ({brokenLinks.length})
              </h3>
              {brokenLinks.length === 0 ? (
                <p className="text-xs text-slate-400">所有双链目标页面均存在。</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {brokenLinks.map((bl, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg bg-[#040e1a]/75 border border-rose-400/25 space-y-1"
                    >
                      <div className="font-mono text-rose-300 break-all">
                        缺失: {bl.missing_target}
                      </div>
                      <Link
                        href={`/wiki?path=${encodeURIComponent(bl.source)}`}
                        className="text-slate-300 hover:text-emerald-300 underline block truncate"
                      >
                        出自: {bl.source}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="holo-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Unlink className="w-4 h-4 text-cyan-400" />
                孤立页面 ({orphanPages.length})
              </h3>
              {orphanPages.length === 0 ? (
                <p className="text-xs text-slate-400">所有页面均已接入双链网络。</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {orphanPages.map((p) => (
                    <Link
                      key={p.path}
                      href={`/wiki?path=${encodeURIComponent(p.path)}`}
                      className="block p-2.5 rounded-lg bg-[#040e1a]/75 border border-cyan-400/25 hover:border-cyan-300/60 transition-colors"
                    >
                      <div className="font-medium text-white">{p.title}</div>
                      <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5">
                        {p.path}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="holo-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-amber-400" />
                缺少 raw/ 溯源 ({ungroundedPages.length})
              </h3>
              {ungroundedPages.length === 0 ? (
                <p className="text-xs text-slate-400">所有页面均包含原始资料溯源。</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {ungroundedPages.map((p) => (
                    <Link
                      key={p.path}
                      href={`/wiki?path=${encodeURIComponent(p.path)}`}
                      className="block p-2.5 rounded-lg bg-[#040e1a]/75 border border-amber-400/25 hover:border-amber-300/60 transition-colors"
                    >
                      <div className="font-medium text-white">{p.title}</div>
                      <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5">
                        {p.path}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
