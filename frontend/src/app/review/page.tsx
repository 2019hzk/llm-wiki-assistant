"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GitCommitHorizontal, RotateCcw } from "lucide-react";

import { DiffViewer } from "@/components/DiffViewer";
import {
  useCommitDiffQuery,
  useHistoryQuery,
  useRevertCommitMutation,
} from "@/features/history/queries";

function ReviewPageInner() {
  const searchParams = useSearchParams();
  const initialCommit = searchParams.get("commit");

  const [selectedHash, setSelectedHash] = useState<string | null>(initialCommit);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: commits = [] } = useHistoryQuery();
  const activeHash = selectedHash ?? commits[0]?.hash ?? null;
  const { data: diffData, isLoading: loadingDiff } = useCommitDiffQuery(activeHash);
  const revertCommit = useRevertCommitMutation();

  useEffect(() => {
    if (!selectedHash && commits[0]?.hash) {
      setSelectedHash(commits[0].hash);
    }
  }, [commits, selectedHash]);

  const handleRevert = async () => {
    if (!activeHash) return;
    if (
      !confirm(
        `确定要回滚提交 ${activeHash.slice(0, 7)} 吗？将生成一条新的 Revert 记录并同步刷新索引。`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      const res = await revertCommit.mutateAsync(activeHash);
      setFeedback(`已成功回滚，新提交: ${res.revert_commit.slice(0, 7)}`);
      setSelectedHash(res.revert_commit);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-screen flex overflow-hidden">
      <div className="w-[320px] shrink-0 bg-[#040d14]/65 backdrop-blur-xl border-r border-emerald-400/18 flex flex-col">
        <div className="px-5 py-5 border-b border-emerald-400/15">
          <div className="text-[11.5px] font-mono uppercase tracking-[0.16em] text-emerald-400/90">
            Git Audit Log
          </div>
          <h1 className="font-editorial text-[22px] font-semibold text-white mt-0.5">变更审查</h1>
          <p className="text-[13px] text-slate-300 mt-1">每次 AI 沉淀自动留痕，支持逐行对比与回滚</p>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {commits.length === 0 ? (
            <div className="p-6 text-[14px] text-slate-400 text-center">暂无 Git 提交记录</div>
          ) : (
            commits.map((c) => {
              const active = c.hash === activeHash;
              return (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => {
                    setFeedback(null);
                    setSelectedHash(c.hash);
                  }}
                  className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? "bg-emerald-500/18 border-emerald-400/45 shadow-[0_0_20px_rgba(16,185,129,0.14)]"
                      : "bg-[#08151f]/65 border-slate-800/90 hover:border-emerald-400/30 hover:bg-[#0a1b28]/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono text-[12px] px-2 py-0.5 rounded ${
                        active
                          ? "bg-emerald-400/20 text-emerald-200 font-semibold"
                          : "bg-slate-800 text-slate-200"
                      }`}
                    >
                      {c.short_hash}
                    </span>
                    <span className="text-[12px] text-slate-400">
                      {new Date(c.date).toLocaleString("zh-CN")}
                    </span>
                  </div>
                  <div className="text-[14.5px] font-medium text-white mt-2 line-clamp-2 leading-snug">
                    {c.message}
                  </div>
                  <div className="text-[12.5px] text-emerald-300/85 mt-1.5 font-mono">
                    改动 {c.files_changed.length} 个文件
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-8 space-y-5">
        {feedback && (
          <div className="text-[13.5px] px-4 py-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200">
            {feedback}
          </div>
        )}

        {loadingDiff ? (
          <div className="text-base text-slate-300">加载 Diff 中...</div>
        ) : diffData ? (
          <>
            <div className="holo-card rounded-2xl p-6 flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2.5">
                  <GitCommitHorizontal className="w-5 h-5 text-emerald-400" />
                  <h2 className="text-[17px] font-semibold text-white">{diffData.message}</h2>
                </div>
                <div className="text-[13px] text-slate-300">
                  Commit <code className="font-mono text-emerald-300">{diffData.short_hash}</code> ·{" "}
                  {diffData.author} · {new Date(diffData.date).toLocaleString("zh-CN")}
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  {diffData.files.map((f) => (
                    <span
                      key={f.path}
                      className="text-[12px] font-mono px-2.5 py-1 rounded-md bg-[#040c12]/85 text-slate-100 border border-emerald-400/25"
                    >
                      <span className="text-emerald-400 font-semibold mr-1">{f.status}</span>
                      {f.path}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={revertCommit.isPending}
                onClick={handleRevert}
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-400/40 bg-rose-500/15 text-rose-200 text-[13px] font-medium hover:bg-rose-500/25 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                {revertCommit.isPending ? "回滚中..." : "一键回滚"}
              </button>
            </div>

            <DiffViewer diff={diffData.diff} />
          </>
        ) : (
          <div className="text-base text-slate-300">请选择左侧任意提交查看改动详情。</div>
        )}
      </div>
    </div>
  );
}

export default function ReviewPage() {
  return (
    <Suspense fallback={<div className="p-8 text-base text-slate-300">加载变更记录...</div>}>
      <ReviewPageInner />
    </Suspense>
  );
}
