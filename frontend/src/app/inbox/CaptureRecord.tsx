"use client";

import Link from "next/link";
import {
  AlertCircle, ArrowUpRight, CheckCircle2, ChevronDown, FileText, Film, Globe,
  Loader2, MessageSquareText, NotebookPen, RefreshCw, Sparkles,
} from "lucide-react";
import type { IngestJob } from "@/api/client";
import { type CaptureHistory, useRetryJobMutation } from "@/features/capture/queries";

const SOURCES = {
  url: { label: "网页", icon: Globe, color: "bg-sky-400/10 text-sky-300" },
  note: { label: "随手记录", icon: NotebookPen, color: "bg-teal-400/10 text-teal-300" },
  file: { label: "本地文档", icon: FileText, color: "bg-amber-400/10 text-amber-200" },
  video: { label: "视频", icon: Film, color: "bg-violet-400/10 text-violet-300" },
  qa: { label: "知识问答", icon: MessageSquareText, color: "bg-cyan-400/10 text-cyan-300" },
};

type Pages = CaptureHistory["pages"];

function RecordStatus({ job }: { job: IngestJob }) {
  const done = job.status === "done";
  const failed = job.status === "failed";
  const partial = done && Boolean(job.error_message);
  const labels: Record<string, string> = {
    pending: "排队中", planning: "正在分析", compiling: "正在整理知识",
    done: partial ? "部分沉淀" : "已沉淀", failed: "采集失败",
  };
  const Icon = failed || partial ? AlertCircle : done ? CheckCircle2 : Loader2;
  const color = failed ? "bg-rose-400/10 text-rose-300" : partial ? "bg-amber-400/10 text-amber-200"
    : done ? "bg-emerald-400/10 text-emerald-300" : "bg-sky-400/10 text-sky-200";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${color}`}>
      <Icon size={13} className={!done && !failed ? "animate-spin" : undefined} />
      {labels[job.status] ?? "处理中"}
    </span>
  );
}

function recordSummary(job: IngestJob, pages: Pages) {
  if (job.status !== "done") return null;
  const summary = job.plan_json?.content_summary;
  if (typeof summary === "string" && summary.trim()) return { label: "AI 摘要", text: summary.trim() };

  // Older jobs stored an operational plan, not a source summary.
  const actions = job.plan_json?.actions;
  if (Array.isArray(actions)) {
    const points = actions.flatMap((action) => Array.isArray(action?.key_points) ? action.key_points : [])
      .filter((point): point is string => typeof point === "string" && Boolean(point.trim()));
    if (points.length) return { label: "内容要点", text: [...new Set(points)].slice(0, 3).join("；") };
  }
  const snippets = job.touched_pages?.map((path) => pages[path]?.summary.trim()).filter(Boolean);
  return snippets?.length ? { label: "关联知识摘要", text: snippets.join("；") } : null;
}

function RelatedPages({ job, pages }: { job: IngestJob; pages: Pages }) {
  if (!job.touched_pages?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-slate-400">关联知识</span>
      {job.touched_pages.map((path, index) => {
        const page = pages[path];
        const title = page?.title.trim();
        const fallback = `知识页 ${index + 1}`;
        const name = !title || /\.md$/i.test(title) ? fallback : title;
        return page ? (
          <Link
            key={path}
            href={`/wiki?path=${encodeURIComponent(path)}`}
            title={page.title}
            className="max-w-full truncate rounded-lg bg-teal-400/10 px-2.5 py-1.5 text-[13px] text-teal-200 transition-colors hover:bg-teal-300/20"
          >
            {name}
          </Link>
        ) : (
          <span key={path} className="text-slate-400">{fallback}（已移除或未索引）</span>
        );
      })}
    </div>
  );
}

function RecordDetails({ job }: { job: IngestJob }) {
  const tokens = job.token_usage?.total_tokens;
  return (
    <details className="group/details text-xs text-slate-400">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 hover:text-teal-200">
        更多详情 <ChevronDown size={13} className="transition-transform group-open/details:rotate-180" />
      </summary>
      <div className="mt-3 space-y-1.5 rounded-xl bg-slate-950/40 p-3 leading-5 wrap-anywhere">
        <p>原始文件：{job.raw_path}</p>
        {job.touched_pages?.length ? <p>关联文件：{job.touched_pages.join("、")}</p> : null}
        {job.commit_hash && <p>提交编号：{job.commit_hash}</p>}
        {typeof tokens === "number" && <p>模型用量：{tokens.toLocaleString()} Tokens</p>}
        {job.finished_at && <p>结束时间：{new Date(job.finished_at).toLocaleString("zh-CN")}</p>}
        {job.stage_detail && <p>处理进度：{job.stage_detail}</p>}
        {job.error_message && <p className="whitespace-pre-wrap text-rose-200">{job.error_message}</p>}
      </div>
    </details>
  );
}

export function CaptureRecord({ job, pages }: { job: IngestJob; pages: Pages }) {
  const retry = useRetryJobMutation();
  const source = SOURCES[job.source_type as keyof typeof SOURCES] ?? SOURCES.file;
  const summary = recordSummary(job, pages);
  const rawUrl = `/wiki?path=${encodeURIComponent(job.raw_path)}`;
  const failed = job.status === "failed";
  return (
    <article className="space-y-3.5 rounded-2xl border border-sky-200/15 bg-[#071b2e]/90 p-4 shadow-lg shadow-slate-950/10 backdrop-blur-lg transition hover:border-teal-300/35 hover:shadow-[0_0_24px_#2dd4bf0c] @min-[540px]:p-5">
      <div className="flex items-start gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${source.color}`}>
          <source.icon size={19} />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-[1_1_230px]">
            <h3 className="text-base leading-6 font-semibold wrap-anywhere text-white">
              <Link href={rawUrl} className="hover:text-teal-200">{job.title.trim() || "未命名资料"}</Link>
            </h3>
            <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
              {source.label}
              {job.created_at && (
                <>
                  <span aria-hidden="true">·</span>
                  <time dateTime={job.created_at}>
                    {new Date(job.created_at).toLocaleString("zh-CN", {
                      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
                    })}
                  </time>
                </>
              )}
            </div>
          </div>
          <RecordStatus job={job} />
        </div>
      </div>
      {summary && (
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-teal-200/85">
            <Sparkles size={13} /> {summary.label}
          </p>
          <p className="text-sm leading-6 wrap-anywhere text-slate-200">{summary.text}</p>
        </div>
      )}
      <RelatedPages job={job} pages={pages} />
      {(failed || job.error_message) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-amber-200">
          {failed ? "本次整理未完成，可在详情中查看原因。" : "部分知识页未能更新，请查看详情。"}
          {failed && (
            <button
              type="button"
              onClick={() => retry.mutate(job.id)}
              disabled={retry.isPending}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-teal-300/10 px-3 py-1.5 text-teal-200 hover:bg-teal-300/20 disabled:opacity-60"
            >
              <RefreshCw size={13} className={retry.isPending ? "animate-spin" : undefined} /> 重试
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2 border-t border-sky-100/10 pt-3 text-xs text-slate-300">
        <Link href={rawUrl} className="inline-flex items-center gap-1 hover:text-teal-200">
          查看原文 <ArrowUpRight size={13} />
        </Link>
        {job.commit_hash && (
          <Link href={`/review?commit=${encodeURIComponent(job.commit_hash)}`} className="hover:text-teal-200">
            查看变更
          </Link>
        )}
        <RecordDetails job={job} />
      </div>
    </article>
  );
}
