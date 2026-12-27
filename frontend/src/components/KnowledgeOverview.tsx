"use client";

import Link from "next/link";
import { Orbit, RefreshCw } from "lucide-react";
import { useWikiOverviewQuery } from "@/features/wiki/queries";

const METRICS = [
  { key: "pages", label: "知识页面", href: "/wiki" },
  { key: "links", label: "知识关联", href: "/graph" },
  { key: "videos", label: "收藏视频", href: "/videos" },
  { key: "ingested_today", label: "今日沉淀", href: "/inbox" },
] as const;

const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

function Constellation() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 110 60"
      className="pointer-events-none absolute -top-1 -right-1 w-[44%] max-w-32 text-cyan-200"
    >
      <path d="M0 43 26 27 46 34 68 13 91 22 110 8M68 13 78 43 91 22 110 38" stroke="currentColor" strokeWidth=".7" opacity=".32" fill="none" />
      <g fill="currentColor">
        <circle cx="26" cy="27" r="1.6" />
        <circle cx="46" cy="34" r="1.1" />
        <circle cx="68" cy="13" r="1.8" />
        <circle cx="91" cy="22" r="1.4" />
        <circle cx="78" cy="43" r="1.1" />
        <circle cx="36" cy="12" r=".8" />
        <circle cx="99" cy="47" r=".7" />
        <circle cx="68" cy="13" r="6" className="blur-sm opacity-60" />
      </g>
    </svg>
  );
}

export function KnowledgeOverview() {
  const { data, isError, refetch } = useWikiOverviewQuery();

  return (
    <section
      aria-label="知识宇宙"
      className="relative overflow-hidden rounded-2xl border border-teal-200/15 bg-[radial-gradient(ellipse_at_top_right,rgba(34,211,238,.14),transparent_65%),linear-gradient(135deg,#0b2739,#091c32)] p-3 @min-[230px]:px-4"
    >
      <Constellation />
      <h2 className="relative flex items-center gap-2 text-[13px] font-medium tracking-wide text-teal-100">
        <Orbit size={16} className="text-teal-300" />
        知识宇宙
      </h2>
      {isError ? (
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-3 flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 hover:text-teal-200"
        >
          <RefreshCw size={13} /> 统计暂不可用，重试
        </button>
      ) : (
        <div className="relative mt-3 grid grid-cols-2 gap-x-2 gap-y-2.5 @min-[340px]:grid-cols-4">
          {METRICS.map(({ key, label, href }) => {
            const value = data?.[key];
            const today = key === "ingested_today";
            return (
              <Link
                key={key}
                href={href}
                title={`${today ? "今日成功入库任务" : label}：${value ?? "读取中"}`}
                className="group rounded-md"
              >
                <span className="block text-xs text-slate-400 group-hover:text-teal-200">{label}</span>
                <span className={`block text-lg leading-6 font-semibold tabular-nums ${today ? "text-teal-300" : "text-slate-100"}`}>
                  {value === undefined ? "—" : `${today ? "+" : ""}${compact.format(value)}`}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
