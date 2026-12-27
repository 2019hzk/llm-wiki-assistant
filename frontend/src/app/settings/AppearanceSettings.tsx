import { useEffect, useRef, useState } from "react";
import { Check, Music2, Play, RotateCcw, Sparkles, Square, Upload } from "lucide-react";
import type { SkyThemeMode } from "@/api/client";
import type { SkyConfigEventDetail } from "@/components/WorkspaceStage";
import { CinematicBgmPlayer } from "@/features/voice/cinematicBgm";
import {
  useDeleteCustomBgmMutation,
  useUploadCustomBgmMutation,
  useWelcomeGuideQuery,
} from "@/features/voice/queries";
import { type EditorProps, Feedback, Field, Section, secondary } from "./Controls";

const SKIES = [
  { id: "auto", name: "随时间自动", sky: "linear-gradient(120deg,#61bded,#ffbf8f 43%,#8b72b8 62%,#101e53)" },
  { id: "day", name: "晴空流云", sky: "linear-gradient(#2e93dc,#96dafa 65%,#e2f5fd)" },
  { id: "dusk", name: "晚霞火烧云", sky: "linear-gradient(#564d95,#e78386 55%,#ffc473 84%)" },
  { id: "night", name: "银河弯月", sky: "linear-gradient(150deg,#080e36,#243574 48%,#2c858b)" },
] as const;

function SkyPreview({ mode, sky }: { mode: SkyThemeMode; sky: string }) {
  return (
    <svg viewBox="0 0 200 90" aria-hidden="true" style={{ background: sky }} className="w-full">
      {(mode === "auto" || mode === "night") && (
        <g fill="#ecfeff">
          <path d="M154 13a12 12 0 1 0 13 16 13 13 0 0 1-13-16" />
          <path d="M116 19l1.5 4.5L122 25l-4.5 1.5L116 31l-1.5-4.5L110 25l4.5-1.5Z" />
          {[12, 32, 57, 78, 84, 97, 105, 127, 137, 172, 185, 191].map((x) => (
            <circle key={x} cx={x} cy={7 + (x * 7) % 37} r={x % 3 ? 0.8 : 1.2} />
          ))}
        </g>
      )}
      {mode !== "night" && (
        <>
          <circle cx={mode === "dusk" ? 110 : 49} cy={mode === "dusk" ? 53 : 27} r="12" fill="#fff4cb" />
          <path d="M12 39q6-8 18-5 10-12 23-2 11-1 15 6ZM121 23q9-8 20-5 13-9 25 4Z" fill="#fff" opacity=".45" />
        </>
      )}
      <path d="M0 60 29 43 68 63 93 53 143 69 175 44 200 57V90H0Z" fill="#142d50" opacity=".52" />
      <path d="M0 76 43 54 72 70 91 65 130 77 172 57 200 66V90H0Z" fill="#102944" opacity=".8" />
      <path d="M0 73Q42 64 93 83Q146 87 200 63V90H0Z" fill="#071c30" />
    </svg>
  );
}

function Toggle({ label, checked, onChange }: {
  label: string; checked: boolean; onChange: (value: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-sky-200/5 px-4 py-3 text-sm">
      {label}
      <span className={`flex h-6 w-11 items-center rounded-full p-1 transition-colors ${checked ? "bg-teal-400" : "bg-slate-600"}`}>
        <span className={`size-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : ""}`} />
      </span>
    </button>
  );
}

function MusicControls() {
  const guide = useWelcomeGuideQuery();
  const upload = useUploadCustomBgmMutation();
  const remove = useDeleteCustomBgmMutation();
  const custom = guide.data?.bgm_url;
  const busy = upload.isPending || remove.isPending;
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState(false);
  const player = useRef<CinematicBgmPlayer | null>(null);

  useEffect(() => {
    if (!playing) return;
    const bgm = new CinematicBgmPlayer();
    player.current = bgm;
    const stop = setTimeout(() => setPlaying(false), 10_000);
    void bgm.start(custom).then(() => {
      if (player.current !== bgm) bgm.stopImmediate();
    }).catch(() => {
      if (player.current === bgm) {
        setPlayError(true);
        setPlaying(false);
      }
    });
    return () => {
      clearTimeout(stop);
      player.current = null;
      bgm.stopImmediate();
    };
  }, [playing, custom]);

  if (guide.isPending) return <Feedback tone="info">正在读取配乐…</Feedback>;
  if (guide.isError) return <Feedback tone="error">无法读取配乐，请稍后再试</Feedback>;
  const error = upload.error || remove.error;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px]">
          <p className="flex items-center gap-2 font-medium"><Music2 size={16} className="text-teal-300" />{custom ? "自定义配乐" : "内置配乐"}</p>
          <p className="mt-1.5 text-xs text-slate-400">上传音频或视频替换配乐。替换与恢复会立即生效。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={busy}
            onClick={() => { setPlayError(false); setPlaying(!playing); }}>
            {playing ? <Square size={14} /> : <Play size={14} />} {playing ? "停止" : "试听 10 秒"}
          </button>
          <label className={`${secondary} focus-within:ring-1 focus-within:ring-teal-300`}>
            <Upload size={14} /> 上传配乐
            <input type="file" className="sr-only" disabled={busy} accept=".mp3,.wav,.ogg,.m4a,.mp4,.mov,.webm,.mkv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file || (custom && !window.confirm("替换当前自定义配乐？上传成功后立即生效。"))) return;
                setPlaying(false);
                setPlayError(false);
                remove.reset();
                upload.mutate(file);
              }} />
          </label>
          {custom && (
            <button type="button" className={secondary} disabled={busy} onClick={() => {
              if (!window.confirm("删除当前自定义配乐并恢复内置配乐？")) return;
              setPlaying(false);
              setPlayError(false);
              upload.reset();
              remove.mutate();
            }}>
              <RotateCcw size={14} /> 恢复默认
            </button>
          )}
        </div>
      </div>
      {busy && <Feedback tone="info">正在更新配乐…</Feedback>}
      {error && <Feedback tone="error">{error.message}</Feedback>}
      {playError && <Feedback tone="error">无法播放，请检查浏览器的声音权限</Feedback>}
      {!playError && (upload.isSuccess || remove.isSuccess) && <Feedback tone="success">配乐已更新</Feedback>}
    </div>
  );
}

function preview(detail: SkyConfigEventDetail) {
  window.dispatchEvent(new CustomEvent("wiki:config-updated", { detail }));
}

export function AppearanceSettings({ saved, value, change }: EditorProps) {
  const lastSaved = useRef(saved);
  useEffect(() => {
    lastSaved.current = saved;
  }, [saved]);
  useEffect(() => {
    preview({ sky_theme: value.sky_theme, sky_title: value.sky_title.trim() || "完美世界" });
  }, [value.sky_theme, value.sky_title]);
  useEffect(() => () => {
    const { sky_theme, sky_title } = lastSaved.current;
    preview({ sky_theme, sky_title });
  }, []);

  return (
    <>
      <Section title="背景主题" hint="选择后实时预览，保存后应用到工作台。"
        action={<button type="button" className={secondary} onClick={() => window.dispatchEvent(new CustomEvent("wiki:celebrate"))}>
          <Sparkles size={15} className="text-amber-200" /> 预览入库庆典
        </button>}>
        <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
          {SKIES.map(({ id, name, sky }) => (
            <button key={id} type="button" aria-pressed={value.sky_theme === id} onClick={() => change({ sky_theme: id })}
              className="cursor-pointer overflow-hidden rounded-xl border border-sky-100/15 bg-black/15 text-slate-300 transition hover:border-sky-200/40 aria-pressed:border-teal-300 aria-pressed:bg-teal-300/10 aria-pressed:text-teal-100">
              <SkyPreview sky={sky} mode={id} />
              <span className="flex items-center justify-between px-3 py-2.5 text-[13px]">
                {name}{value.sky_theme === id && <Check size={15} />}
              </span>
            </button>
          ))}
        </div>
        <Field label="星空题字" required={false} maxLength={10} value={value.sky_title}
          placeholder="完美世界（最多 10 个字）" onChange={(sky_title) => change({ sky_title })} />
        <div className="flex flex-wrap gap-2">
          {["完美世界", "一叶遮天", "格物致知", "知行合一", "星辰大海"].map((text) => (
            <button key={text} type="button" onClick={() => change({ sky_title: text })}
              className="cursor-pointer rounded-full bg-sky-200/5 px-3 py-1.5 text-xs text-slate-300 hover:text-teal-200 aria-pressed:bg-teal-400/15 aria-pressed:text-teal-200"
              aria-pressed={value.sky_title === text}>{text}</button>
          ))}
        </div>
      </Section>
      <Section title="欢迎页声音">
        <div className="grid gap-3 @min-[480px]:grid-cols-2">
          <Toggle label="开场语音" checked={value.voice_guide_enabled} onChange={(voice_guide_enabled) => change({ voice_guide_enabled })} />
          <Toggle label="背景音乐" checked={value.bgm_enabled} onChange={(bgm_enabled) => change({ bgm_enabled })} />
        </div>
        <MusicControls />
      </Section>
    </>
  );
}
