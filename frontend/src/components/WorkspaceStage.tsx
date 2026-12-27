"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Eye, EyeOff, Moon, Sparkles, Sun, Sunset } from "lucide-react";

import type { SkyThemeMode } from "@/api/client";
import { NeuralParticleCanvas } from "@/components/NeuralParticleCanvas";
import { useJobsQuery } from "@/features/capture/queries";
import { useSettingsQuery, useUpdateSettingsMutation } from "@/features/settings/queries";

const THEME_CYCLE: Array<{
  mode: SkyThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { mode: "auto", label: "四时自动", icon: Clock },
  { mode: "day", label: "晴空流云", icon: Sun },
  { mode: "dusk", label: "晚霞火烧云", icon: Sunset },
  { mode: "night", label: "银河弯月", icon: Moon },
];

export interface SkyConfigEventDetail {
  sky_title?: string;
  sky_theme?: SkyThemeMode;
}

export function WorkspaceStage({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isWelcomePage = pathname === "/";
  const [immersive, setImmersive] = useState(false);
  const [skyTitle, setSkyTitle] = useState("完美世界");
  const [skyTheme, setSkyTheme] = useState<SkyThemeMode>("auto");
  const [celebrationSeq, setCelebrationSeq] = useState(0);
  const [celebrationToast, setCelebrationToast] = useState<string | null>(null);

  const knownJobsRef = useRef<Map<string, string> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: settingsData } = useSettingsQuery();
  const { data: jobs } = useJobsQuery({ silentError: true });
  const updateSettings = useUpdateSettingsMutation();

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
    };
  }, [triggerCelebration]);

  useEffect(() => {
    if (!jobs) return;
    if (knownJobsRef.current === null) {
      const initMap = new Map<string, string>();
      for (const j of jobs) initMap.set(j.id, j.status);
      knownJobsRef.current = initMap;
      return;
    }
    const prevMap = knownJobsRef.current;
    for (const j of jobs) {
      const prevStatus = prevMap.get(j.id);
      if (j.status === "done" && prevStatus !== "done") {
        triggerCelebration(j.title || j.raw_path);
      }
      prevMap.set(j.id, j.status);
    }
  }, [jobs, triggerCelebration]);

  const cycleTheme = async () => {
    const idx = THEME_CYCLE.findIndex((t) => t.mode === skyTheme);
    const nextItem = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length] ?? THEME_CYCLE[0];
    if (!nextItem) return;
    const next = nextItem.mode;
    setSkyTheme(next);
    window.dispatchEvent(
      new CustomEvent<SkyConfigEventDetail>("wiki:config-updated", {
        detail: { sky_theme: next },
      })
    );
    updateSettings.mutate({ sky_theme: next });
  };

  const currentThemeMeta = THEME_CYCLE.find((t) => t.mode === skyTheme) ?? THEME_CYCLE[0]!;
  const ThemeIcon = currentThemeMeta.icon;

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
          <Sparkles className="w-4 h-4 text-amber-300 animate-spin" />
          <span>{celebrationToast}</span>
        </div>
      )}

      <main
        className={`relative z-10 h-full overflow-y-auto transition-opacity duration-500 ${
          !isWelcomePage && immersive ? "opacity-0 pointer-events-none select-none" : "opacity-100"
        }`}
      >
        {children}
      </main>

      {!isWelcomePage && (
        <div className="fixed bottom-5 right-5 z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={cycleTheme}
          title="点击切换天象模式（四时自动 / 晴空流云 / 晚霞火烧云 / 银河弯月）"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#061c32]/78 hover:bg-[#092948]/90 backdrop-blur-xl border border-sky-200/30 text-xs font-medium text-sky-100 shadow-lg transition-all cursor-pointer"
        >
          <ThemeIcon className="w-3.5 h-3.5 text-amber-300" />
          <span>{currentThemeMeta.label}</span>
        </button>

        <button
          type="button"
          onClick={() => triggerCelebration()}
          title="预览入库成功庆典（金色灵气光柱 + 流星雨）"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#061c32]/78 hover:bg-amber-950/80 backdrop-blur-xl border border-amber-300/35 text-xs font-medium text-amber-200 shadow-lg transition-all cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>灵气庆典</span>
        </button>

        <button
          type="button"
          onClick={() => setImmersive((v) => !v)}
          title={immersive ? "恢复工作台面板" : "隐藏面板，全屏观赏动态画卷"}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#061c32]/78 hover:bg-[#092948]/90 backdrop-blur-xl border border-sky-200/30 text-xs font-medium text-sky-100 shadow-lg transition-all cursor-pointer"
        >
          {immersive ? (
            <>
              <Eye className="w-3.5 h-3.5 text-emerald-300" />
              <span>恢复面板</span>
            </>
          ) : (
            <>
              <EyeOff className="w-3.5 h-3.5 text-sky-300" />
              <span>全景观赏</span>
            </>
          )}
        </button>
        </div>
      )}
    </div>
  );
}
