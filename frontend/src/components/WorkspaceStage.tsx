"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

import type { SkyThemeMode } from "@/api/client";
import { NeuralParticleCanvas } from "@/components/NeuralParticleCanvas";
import { useJobsQuery } from "@/features/capture/queries";
import { useSettingsQuery } from "@/features/settings/queries";
import { wikiKeys } from "@/features/wiki/queries";

export interface SkyConfigEventDetail {
  sky_title?: string;
  sky_theme?: SkyThemeMode;
}

export function WorkspaceStage({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const isWelcomePage = pathname === "/";
  const [skyTitle, setSkyTitle] = useState("完美世界");
  const [skyTheme, setSkyTheme] = useState<SkyThemeMode>("auto");
  const [celebrationSeq, setCelebrationSeq] = useState(0);
  const [celebrationToast, setCelebrationToast] = useState<string | null>(null);

  const knownJobsRef = useRef<Map<string, string> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: settingsData } = useSettingsQuery();
  const { data: jobs } = useJobsQuery({ silentError: true });

  const triggerCelebration = useCallback((docTitle?: string) => {
    setCelebrationSeq((n) => n + 1);
    setCelebrationToast(
      docTitle ? `灵气升腾 ·《${docTitle}》已沉淀入库！` : "灵气冲霄 · 庆典流星雨已降临！"
    );
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setCelebrationToast(null), 5200);
  }, []);

  useEffect(() => {
    if (settingsData?.sky_title) setSkyTitle(settingsData.sky_title);
    if (settingsData?.sky_theme) setSkyTheme(settingsData.sky_theme);
  }, [settingsData]);

  useEffect(() => {
    const onConfigUpdate = (e: Event) => {
      const detail = (e as CustomEvent<SkyConfigEventDetail>).detail;
      if (detail?.sky_title) setSkyTitle(detail.sky_title);
      if (detail?.sky_theme) setSkyTheme(detail.sky_theme);
    };
    const onManualCelebrate = (e: Event) => {
      const detail = (e as CustomEvent<{ title?: string }>).detail;
      triggerCelebration(detail?.title);
    };

    window.addEventListener("wiki:config-updated", onConfigUpdate);
    window.addEventListener("wiki:celebrate", onManualCelebrate);
    return () => {
      window.removeEventListener("wiki:config-updated", onConfigUpdate);
      window.removeEventListener("wiki:celebrate", onManualCelebrate);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [triggerCelebration]);

  useEffect(() => {
    if (!jobs) return;
    const previous = knownJobsRef.current;
    knownJobsRef.current = new Map(jobs.map((job) => [job.id, job.status]));
    if (!previous) return;
    const completed = jobs.find((job) => job.status === "done" && previous.get(job.id) !== "done");
    if (completed) {
      triggerCelebration(completed.title || "未命名资料");
      void queryClient.invalidateQueries({ queryKey: wikiKeys.overview });
    }
  }, [jobs, queryClient, triggerCelebration]);

  return (
    <div className="relative flex-1 h-screen overflow-hidden bg-[#030916]">
      {!isWelcomePage && (
        <NeuralParticleCanvas
          skyTitle={skyTitle}
          skyTheme={skyTheme}
          celebrationSeq={celebrationSeq}
        />
      )}
      {celebrationToast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-40 px-5 py-2.5 rounded-full bg-amber-950/80 backdrop-blur-xl border border-amber-300/50 text-amber-100 text-sm font-medium shadow-[0_0_30px_rgba(251,191,36,0.4)] flex items-center gap-2.5 pointer-events-none">
          <Sparkles className="w-4 h-4 animate-spin" />
          <span>{celebrationToast}</span>
        </div>
      )}
      <main className="relative z-10 h-full overflow-y-auto">{children}</main>
    </div>
  );
}
