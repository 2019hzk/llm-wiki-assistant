"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookMarked,
  Compass,
  Cpu,
  Film,
  GitCommitHorizontal,
  Inbox,
  MessageSquareText,
  Settings,
  ShieldCheck,
} from "lucide-react";

import { useHealthQuery } from "@/features/settings/queries";

const NAV_ITEMS = [
  { href: "/inbox", label: "采集箱", hint: "INBOX", icon: Inbox },
  { href: "/videos", label: "视频库", hint: "VIDEO", icon: Film },
  { href: "/ask", label: "知识问答", hint: "ASK", icon: MessageSquareText },
  { href: "/wiki", label: "知识库", hint: "WIKI", icon: BookMarked },
  { href: "/graph", label: "知识星图", hint: "GRAPH", icon: Compass },
  { href: "/lint", label: "健康巡检", hint: "LINT", icon: ShieldCheck },
  { href: "/review", label: "变更审查", hint: "DIFF", icon: GitCommitHorizontal },
  { href: "/settings", label: "系统设置", hint: "CORE", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  const { data: health, isError: offline } = useHealthQuery();

  const dbConnected = !offline && Boolean(health?.database.ok);

  return (
    <aside className="w-[252px] shrink-0 h-screen bg-[#061a2c]/88 backdrop-blur-2xl text-slate-100 flex flex-col border-r border-sky-200/20 select-none z-20">
      <div className="px-5 pt-6 pb-5 border-b border-emerald-500/15 flex items-center gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/25 to-cyan-500/25 border border-emerald-400/45 flex items-center justify-center text-emerald-300 shadow-[0_0_22px_rgba(16,185,129,0.28)]">
          <Cpu className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-[16.5px] tracking-tight text-white leading-tight">
            LLM Wiki
          </div>
          <div className="text-[12px] font-mono text-emerald-400/90 truncate mt-0.5">
            NEURAL ENGINE
          </div>
        </div>
      </div>

      <nav aria-label="主导航" className="flex-1 overflow-y-auto px-3.5 py-4 space-y-1.5">
        <div className="px-3 pb-1 text-[12px] font-mono font-semibold uppercase tracking-[0.14em] text-emerald-400/75">
          工作空间
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`group flex items-center justify-between px-3.5 py-2.5 rounded-xl text-[15px] transition-all duration-200 cursor-pointer ${
                active
                  ? "bg-gradient-to-r from-emerald-500/22 to-cyan-500/10 text-white font-semibold border border-emerald-400/40 shadow-[0_0_24px_rgba(16,185,129,0.16)]"
                  : "text-slate-300 border border-transparent hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                    active ? "text-emerald-300" : "text-slate-400 group-hover:text-cyan-300"
                  }`}
                />
                <span>{item.label}</span>
              </span>
              <span
                className={`text-[11px] font-mono ${
                  active ? "text-emerald-300" : "text-slate-500 group-hover:text-slate-300"
                }`}
              >
                {item.hint}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3.5 border-t border-emerald-500/15">
        <Link
          href="/settings"
          className="block rounded-xl bg-[#08151f]/90 hover:bg-[#0b1c29] border border-emerald-400/22 px-4 py-3 transition-all cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              {dbConnected && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  dbConnected ? "bg-emerald-400" : offline ? "bg-rose-500" : "bg-amber-400"
                }`}
              />
            </span>
            <span className="text-[13.5px] font-medium text-slate-100 truncate">
              {offline
                ? "后端服务未启动"
                : dbConnected
                  ? "PostgreSQL 在线"
                  : "PostgreSQL 未就绪"}
            </span>
          </div>
          <div className="mt-1 text-[12px] font-mono text-slate-400 truncate pl-5">
            {offline ? "/api/v1/health/ready" : "PostgreSQL 16 + pgvector"}
          </div>
        </Link>
      </div>
    </aside>
  );
}
