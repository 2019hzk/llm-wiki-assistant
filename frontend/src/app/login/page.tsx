"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Cpu, Eye, EyeOff, Loader2, Lock, User } from "lucide-react";

import { useAuthMeQuery, useLoginMutation } from "@/features/auth/queries";
import { WELCOME_VOICE_SESSION_KEY } from "@/features/voice/useWelcomeVoice";

function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login")) {
    return "/";
  }
  return raw;
}

function LoginFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const targetPath = safeNextPath(searchParams.get("next"));

  const { data: user, isError } = useAuthMeQuery();
  const loginMutation = useLoginMutation();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.authenticated && !isError) {
      router.replace(targetPath);
    }
  }, [user, isError, router, targetPath]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError("请输入账号与密码");
      return;
    }
    setError(null);
    try {
      await loginMutation.mutateAsync({
        username: cleanUser,
        password,
        remember,
      });
      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(WELCOME_VOICE_SESSION_KEY);
      }
      router.replace(targetPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请稍后重试");
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-[430px] holo-card rounded-3xl px-9 py-10 sm:px-10 sm:py-11 space-y-8 border-sky-200/30 shadow-[0_24px_80px_rgba(2,12,27,0.65)]">
        <div className="text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500/25 to-cyan-500/25 border border-emerald-400/45 flex items-center justify-center text-emerald-300 shadow-[0_0_28px_rgba(16,185,129,0.28)]">
            <Cpu className="w-7 h-7" />
          </div>
          <h1 className="font-editorial text-[30px] font-semibold tracking-wider text-white">
            完美世界
          </h1>
          <p className="text-[14px] text-slate-300 leading-relaxed">
            个人知识沉淀与短视频工作台
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="login-username" className="block text-[13px] font-medium text-slate-200">
              账号
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-emerald-300/85 absolute left-4 top-3.5" />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入登录账号"
                className="holo-input w-full pl-11 pr-4 py-3 text-[14.5px] rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="login-password" className="block text-[13px] font-medium text-slate-200">
              密码
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-emerald-300/85 absolute left-4 top-3.5" />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入登录密码"
                className="holo-input w-full pl-11 pr-11 py-3 text-[14.5px] rounded-xl"
              />
              <button
                type="button"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-[13px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="rounded accent-emerald-400"
              />
              三十天内保持登录
            </label>
          </div>

          {error && (
            <div className="text-[13px] text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-xl px-4 py-3 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-[15px] font-semibold shadow-[0_0_28px_rgba(16,185,129,0.35)] disabled:opacity-60 transition-all cursor-pointer"
          >
            {loginMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            {loginMutation.isPending ? "正在验证..." : "登录工作台"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginFormInner />
    </Suspense>
  );
}
