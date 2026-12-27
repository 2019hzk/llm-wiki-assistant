"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  BookMarked,
  Compass,
  Film,
  GitCommitHorizontal,
  Inbox,
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { KnowledgeOverview } from "@/components/KnowledgeOverview";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import { useLogoutMutation } from "@/features/auth/queries";
import { useHealthQuery } from "@/features/settings/queries";
import { WELCOME_VOICE_SESSION_KEY } from "@/features/voice/useWelcomeVoice";

const NAV_GROUPS = [
  {
    title: "探索与采集",
    items: [
      { href: "/", label: "开始欢迎", icon: Sparkles },
      { href: "/inbox", label: "采集箱", icon: Inbox },
      { href: "/videos", label: "视频库", icon: Film },
    ],
  },
  {
    title: "知识空间",
    items: [
      { href: "/ask", label: "知识问答", icon: MessageSquareText },
      { href: "/wiki", label: "知识库", icon: BookMarked },
      { href: "/graph", label: "知识星图", icon: Compass },
    ],
  },
  {
    title: "系统管理",
    items: [
      { href: "/lint", label: "健康巡检", icon: ShieldCheck },
      { href: "/review", label: "变更审查", icon: GitCommitHorizontal },
      { href: "/settings", label: "系统设置", icon: Settings },
    ],
  },
];

function PlanetMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-9 shrink-0 @min-[220px]:size-11">
      <defs>
        <radialGradient id="wiki-planet" cx="32%" cy="22%" r="84%">
          <stop stopColor="#ccfbf1" />
          <stop offset=".38" stopColor="#34d7bc" />
          <stop offset=".76" stopColor="#087b91" />
          <stop offset="1" stopColor="#103356" />
        </radialGradient>
      </defs>
      <circle cx="24" cy="25" r="15" fill="#2dd4bf" className="blur-md motion-safe:animate-pulse" />
      <g transform="rotate(-30 24 25)" stroke="#99f6e4" fill="none">
        <ellipse cx="24" cy="25" rx="23" ry="6" opacity=".55" />
        <circle cx="24" cy="25" r="14" fill="url(#wiki-planet)" strokeWidth=".7" />
        <path d="M1 25a23 6 0 0 0 46 0" strokeWidth="1.6" />
      </g>
      <path fill="#e0fffa" d="M35 1l1.3 4.7L41 7l-4.7 1.3L35 13l-1.3-4.7L29 7l4.7-1.3Z" />
      <circle cx="8" cy="15" r="1.3" fill="#67e8f9" />
    </svg>
  );
}

function Navigation({ collapsed }: { collapsed: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="主导航" className="space-y-[clamp(12px,2vh,24px)]">
      {NAV_GROUPS.map(({ title, items }, index) => (
        <section key={title} aria-label={title} className="space-y-0.5">
          {collapsed ? (
            index > 0 && <div className="mx-auto mb-3 h-px w-6 bg-sky-200/15" />
          ) : (
            <h2 className="mb-1.5 flex items-center gap-3 px-3 text-xs tracking-[.12em] text-teal-200/65">
              {title}
              <span className="h-px flex-1 bg-linear-to-r from-teal-200/15 to-transparent" />
            </h2>
          )}
          {items.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
            return (
              <Link
                key={href}
                href={href}
                title={collapsed ? label : undefined}
                aria-current={active ? "page" : undefined}
                className={`group relative flex h-[clamp(36px,4.65vh,46px)] items-center gap-3.5 rounded-xl border text-[15px] transition-colors ${
                  collapsed ? "justify-center" : "px-4"
                } ${
                  active
                    ? "border-teal-300/20 bg-linear-to-r from-teal-400/20 to-cyan-400/5 font-semibold text-white"
                    : "border-transparent text-slate-300 hover:bg-sky-100/6 hover:text-white"
                }`}
              >
                {active && (
                  <span className="absolute -left-px h-5 w-[3px] rounded-full bg-teal-300 shadow-[0_0_12px_#2dd4bf]" />
                )}
                <Icon
                  aria-hidden="true"
                  size={18}
                  className={active ? "text-teal-200" : "text-slate-400 group-hover:text-teal-200"}
                />
                <span className={collapsed ? "sr-only" : undefined}>{label}</span>
              </Link>
            );
          })}
        </section>
      ))}
    </nav>
  );
}

function Account({ username, collapsed }: { username?: string; collapsed: boolean }) {
  const router = useRouter();
  const { data: health, isError, isPending } = useHealthQuery();
  const logoutMutation = useLogoutMutation();

  const online = !isError && health?.database.ok;
  const status = isPending ? "正在连接知识库" : online ? "知识库在线" : "知识库连接异常";
  const detail = isPending ? "正在检测服务" : online ? "数据库连接正常" : "请检查服务连接";

  const handleLogout = async () => {
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(WELCOME_VOICE_SESSION_KEY);
    }
    await logoutMutation.mutateAsync();
    router.replace("/login");
  };

  return (
    <footer
      className={`group flex shrink-0 items-center gap-2 border-t border-sky-200/10 bg-slate-950/20 px-3 py-3.5 @min-[220px]:px-5 [@media(max-height:820px)]:py-2.5 ${
        collapsed ? "flex-col" : ""
      }`}
    >
      <Link
        href="/settings"
        title={`${username ?? ""} · ${status} · ${detail}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg hover:text-teal-200"
      >
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full border border-teal-200/25 bg-linear-to-br from-teal-400/30 to-sky-500/15 text-sm font-semibold text-teal-100">
          <span aria-hidden="true">{Array.from(username || "我")[0]?.toUpperCase()}</span>
          <span className="absolute right-0 bottom-0 size-2.5 rounded-full bg-[#06192b] ring-2 ring-[#06192b]">
            {online && <span className="absolute inset-0 rounded-full bg-emerald-400/60 motion-safe:animate-ping" />}
            <span className={`absolute inset-0 rounded-full ${
              isPending ? "bg-amber-400" : online ? "bg-emerald-400" : "bg-rose-500"
            }`} />
          </span>
        </span>
        <span className={collapsed ? "sr-only" : "min-w-0"}>
          <span className="block truncate text-sm font-medium">{username || "个人中心"}</span>
          <span role="status" className={`mt-0.5 block text-xs ${
            online ? "text-emerald-300/90" : isPending ? "text-amber-300" : "text-rose-300"
          }`}>
            {status}
          </span>
        </span>
      </Link>
      {username && (
        <button
          type="button"
          onClick={handleLogout}
          disabled={logoutMutation.isPending}
          aria-label="退出登录"
          title="退出登录"
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 transition hover:bg-rose-400/10 hover:text-rose-200 [@media(hover:hover)]:group-[:not(:hover):not(:focus-within)]:opacity-0"
        >
          <LogOut size={16} />
        </button>
      )}
    </footer>
  );
}

export function Sidebar({ username }: { username?: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const toggleLabel = collapsed ? "展开侧栏" : "折叠侧栏";

  return (
    <ResizableSidebar collapsed={collapsed}>
      <header className="flex shrink-0 items-center justify-center gap-2 border-b border-sky-200/10 px-2 py-[clamp(12px,2vh,24px)] @min-[220px]:px-4 [@media(max-height:820px)]:py-2.5">
        {!collapsed && (
          <>
            <PlanetMark />
            <div className="min-w-0 flex-1">
              <h1 className="w-fit whitespace-nowrap bg-linear-to-r from-white to-teal-200 bg-clip-text text-lg font-semibold tracking-widest text-transparent">
                完美世界
              </h1>
              <p className="truncate text-xs text-slate-400">个人知识工作台</p>
            </div>
          </>
        )}
        <button
          type="button"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          aria-controls="workspace-navigation"
          onClick={() => setCollapsed((value) => !value)}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-teal-200"
        >
          {collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={17} />}
        </button>
      </header>
      <div
        id="workspace-navigation"
        className="min-h-0 flex-1 overflow-y-auto px-2.5 py-4 @min-[220px]:px-3.5 [@media(max-height:820px)]:py-2.5"
      >
        <div className="flex min-h-full flex-col justify-between gap-6 [@media(max-height:820px)]:gap-3">
          <Navigation collapsed={collapsed} />
          {!collapsed && <KnowledgeOverview />}
        </div>
      </div>
      <Account username={username} collapsed={collapsed} />
    </ResizableSidebar>
  );
}
