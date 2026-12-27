"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Loader2 } from "lucide-react";

import { NeuralParticleCanvas } from "@/components/NeuralParticleCanvas";
import { Sidebar } from "@/components/Sidebar";
import { WorkspaceStage } from "@/components/WorkspaceStage";
import { useAuthMeQuery } from "@/features/auth/queries";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === "/login";

  const { data: user, isLoading, isError } = useAuthMeQuery();
  const authenticated = Boolean(user?.authenticated) && !isError;

  useEffect(() => {
    if (isLoading) return;
    if (!authenticated && !isLoginPage) {
      const next = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.replace(`/login${next}`);
    }
  }, [authenticated, isLoading, isLoginPage, pathname, router]);

  if (isLoginPage) {
    return (
      <div className="relative flex-1 h-screen overflow-hidden">
        <NeuralParticleCanvas skyTitle="完美世界" skyTheme="night" celebrationSeq={0} />
        <main className="relative z-10 h-full overflow-y-auto">{children}</main>
      </div>
    );
  }

  if (isLoading || !authenticated) {
    return (
      <div className="relative flex-1 h-screen overflow-hidden">
        <NeuralParticleCanvas skyTitle="完美世界" skyTheme="night" celebrationSeq={0} />
        <div className="relative z-10 h-full flex items-center justify-center">
          <div className="holo-card rounded-2xl px-7 py-5 flex items-center gap-3 text-sm text-slate-200">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-300" />
            <span>{isLoading ? "正在核验登录状态..." : "正在前往登录页面..."}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <Sidebar username={user?.username} />
      <WorkspaceStage>{children}</WorkspaceStage>
    </>
  );
}
