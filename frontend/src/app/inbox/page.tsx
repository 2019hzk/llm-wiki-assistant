"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Inbox, Loader2, RefreshCw, Search } from "lucide-react";
import {
  type CaptureHistory,
  HISTORY_PAGE_SIZE,
  type HistoryState,
  useCaptureHistoryQuery,
} from "@/features/capture/queries";
import { CaptureComposer } from "./CaptureComposer";
import { CaptureRecord } from "./CaptureRecord";

const FILTERS: Record<HistoryState, string> = {
  all: "全部", processing: "处理中", done: "已沉淀", failed: "失败",
};

function InboxHeader({ history }: { history?: CaptureHistory }) {
  const stats = [
    { name: "今日采集", value: history?.today, color: "text-white" },
    { name: "处理中", value: history?.processing, color: "text-sky-200" },
    { name: "已沉淀", value: history?.done, color: "text-teal-200" },
  ];
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 px-1 text-shadow-md">
      <div>
        <h1 className="font-editorial text-3xl font-semibold tracking-wide text-white">采集箱</h1>
        <p className="mt-1.5 text-sm text-slate-200">收藏网页、记录想法，把零散的资料整理成知识。</p>
      </div>
      <dl className="flex gap-6 @min-[680px]:gap-8">
        {stats.map(({ name, value, color }) => (
          <div key={name} className="flex flex-col-reverse gap-1">
            <dt className="text-xs text-slate-300">{name}</dt>
            <dd className={`text-xl font-semibold tabular-nums ${color}`}>{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
    </header>
  );
}

function Timeline({ history }: { history: CaptureHistory }) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const groups = new Map<string, CaptureHistory["items"]>();
  for (const job of history.items) {
    const day = job.created_at && new Date(job.created_at).toDateString();
    const group = day === today.toDateString() ? "今天" : day === yesterday.toDateString() ? "昨天" : "更早";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)?.push(job);
  }
  return (
    <div className="space-y-6">
      {Array.from(groups, ([label, jobs]) => (
        <section key={label} aria-label={label} className="relative">
          <div aria-hidden="true" className="absolute top-3 bottom-3 left-1 hidden w-px bg-linear-to-b from-teal-300/40 to-transparent @min-[540px]:block" />
          <h2 className="mb-3 flex items-center gap-3 text-[13px] font-medium text-teal-100 text-shadow-md">
            <span className="size-[9px] rounded-full bg-teal-300 shadow-[0_0_12px_#2dd4bf88]" />
            {label}
          </h2>
          <div className="space-y-3 @min-[540px]:pl-6">
            {jobs.map((job) => <CaptureRecord key={job.id} job={job} pages={history.pages} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function InboxPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [state, setState] = useState<HistoryState>("all");
  const [page, setPage] = useState(1);
  const records = useRef<HTMLElement>(null);
  const { data, isPending, isError, isFetching, refetch } = useCaptureHistoryQuery(query, state, page);
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / HISTORY_PAGE_SIZE));
  const filtered = Boolean(query || state !== "all");

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    // A retry or completed job can remove the last item from a filtered page.
    if (data && page > pageCount) setPage(pageCount);
  }, [data, page, pageCount]);

  function reset() {
    setSearch("");
    setQuery("");
    setState("all");
    setPage(1);
  }

  function navigate(next: number) {
    records.current?.scrollIntoView({ block: "start" });
    setPage(next);
  }

  return (
    <div className="@container mx-auto max-w-[980px] space-y-5 px-[clamp(12px,3vw,36px)] pt-32 pb-16">
      <InboxHeader history={data} />
      <CaptureComposer onCaptured={reset} />
      <section ref={records} aria-label="采集记录" className="scroll-mt-5 space-y-4 pt-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-sky-200/10 bg-[#06192b]/85 px-4 py-3 backdrop-blur-xl">
          <h2 className="shrink-0 text-base font-semibold text-white">
            采集记录 <span className="ml-1 text-xs font-normal text-slate-400">{data?.total}</span>
          </h2>
          <div className="order-last flex w-full flex-wrap gap-1 @min-[740px]:order-none @min-[740px]:w-auto">
            {(Object.keys(FILTERS) as HistoryState[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={state === key}
                onClick={() => { setState(key); setPage(1); }}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                  state === key ? "bg-teal-400/15 text-teal-200" : "text-slate-400 hover:text-white"
                }`}
              >
                {FILTERS[key]}
              </button>
            ))}
          </div>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
            <label className="flex min-w-[110px] flex-1 items-center gap-2 rounded-lg border border-sky-200/15 bg-slate-950/40 px-3 py-2 text-slate-400 focus-within:border-teal-300/50 @min-[540px]:max-w-60">
              <Search size={15} className="shrink-0" />
              <input
                type="search"
                aria-label="搜索采集标题"
                placeholder="搜索标题"
                value={search}
                maxLength={200}
                onChange={(e) => setSearch(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none"
              />
            </label>
            <button
              title="刷新记录"
              aria-label="刷新记录"
              disabled={isFetching}
              onClick={() => void refetch()}
              className="cursor-pointer rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-teal-200"
            >
              <RefreshCw size={15} className={isFetching ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
        {isError && (
          <p role="alert" className="holo-card rounded-xl p-4 text-center text-sm text-rose-200">
            采集记录加载失败。<button onClick={() => void refetch()} className="cursor-pointer underline">重新加载</button>
          </p>
        )}
        {isPending && (
          <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-slate-300">
            <Loader2 size={16} className="animate-spin" /> 正在读取采集记录
          </div>
        )}
        {data && !data.total && (
          <div className="holo-card space-y-3 rounded-2xl p-9 text-center text-sm text-slate-300">
            <Inbox className="mx-auto text-teal-200/80" />
            <p>{filtered ? "没有符合条件的记录" : "还没有采集记录，从一条链接或一段笔记开始吧。"}</p>
            {filtered && <button onClick={reset} className="cursor-pointer text-teal-200">清除筛选</button>}
          </div>
        )}
        {data && <Timeline history={data} />}
        {pageCount > 1 && (
          <nav aria-label="采集记录分页" className="flex items-center justify-center gap-5 pt-3 text-sm text-slate-200">
            <button
              onClick={() => navigate(page - 1)}
              disabled={page <= 1}
              className="holo-card inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-2 hover:text-teal-200 disabled:opacity-40"
            >
              <ChevronLeft size={15} /> 上一页
            </button>
            <span>{page} / {pageCount}</span>
            <button
              onClick={() => navigate(page + 1)}
              disabled={page >= pageCount}
              className="holo-card inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-2 hover:text-teal-200 disabled:opacity-40"
            >
              下一页 <ChevronRight size={15} />
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
