"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Volume2 } from "lucide-react";

import type { WelcomeGuide } from "@/api/client";
import { CinematicBgmPlayer } from "@/features/voice/cinematicBgm";
import { WELCOME_VOICE_SESSION_KEY } from "@/features/voice/useWelcomeVoice";

const VIDEO_SRC = "/video/huang-entrance.mp4?v=2";
// welcome-huang.mp3 is 3.02s; video is 5.06s -> trigger at 1.85s so voice finishes at ~4.87s right on golden-eyes climax
const VOICE_TRIGGER_SEC = 1.85;
const FINAL_HOLD_SEC = 4.92;

const MENU_ITEMS = [
  { href: "/inbox", title: "采集知识", desc: "收录文章与随想，沉淀入库" },
  { href: "/videos", title: "短视频库", desc: "珍藏视频号与抖音原片及逐字稿" },
  { href: "/ask", title: "知识问答", desc: "随时唤醒过往全部思考与记忆" },
  { href: "/graph", title: "知识星图", desc: "俯瞰概念与双链交织的星辰脉络" },
] as const;

interface HuangCinemaMenuProps {
  guide: WelcomeGuide | undefined;
}

export function HuangCinemaMenu({ guide }: HuangCinemaMenuProps) {
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const ambientVideoRef = useRef<HTMLVideoElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(false);

  const isPlayingRef = useRef(false);
  const voiceTriggeredRef = useRef(false);
  const autoAttemptedRef = useRef(false);

  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmRef = useRef<CinematicBgmPlayer | null>(null);

  isPlayingRef.current = isPlaying;

  const getBgm = useCallback(() => {
    if (!bgmRef.current) {
      bgmRef.current = new CinematicBgmPlayer();
    }
    return bgmRef.current;
  }, []);

  const stopAllAudio = useCallback(() => {
    bgmRef.current?.stopImmediate();
    if (voiceAudioRef.current) {
      voiceAudioRef.current.pause();
      voiceAudioRef.current.currentTime = 0;
    }
  }, []);

  const prepareVoiceAudio = useCallback((url: string): HTMLAudioElement => {
    let voice = voiceAudioRef.current;
    if (!voice) {
      voice = new Audio(url);
      voice.preload = "auto";
      voiceAudioRef.current = voice;
    } else {
      voice.pause();
      voice.currentTime = 0;
    }
    voice.volume = 1.0;
    return voice;
  }, []);

  const fireLongxiaochengVoice = useCallback(async () => {
    if (!guide || voiceTriggeredRef.current) return;
    voiceTriggeredRef.current = true;

    if (guide.bgm_enabled) {
      getBgm().duckForVoice();
    }

    const voice = prepareVoiceAudio(guide.audio_url);
    try {
      await voice.play();
    } catch {
      // Keep visual entrance running cleanly
    }
  }, [getBgm, guide, prepareVoiceAudio]);

  const seekBothToFinalFrame = useCallback(() => {
    for (const v of [mainVideoRef.current, ambientVideoRef.current]) {
      if (!v) continue;
      const setHold = () => {
        v.pause();
        v.currentTime = FINAL_HOLD_SEC;
      };
      if (v.readyState >= 1) {
        setHold();
      } else {
        v.addEventListener("loadedmetadata", setHold, { once: true });
      }
    }
    setHasPlayed(true);
  }, []);

  const startEntrance = useCallback(async () => {
    const mainVideo = mainVideoRef.current;
    const ambientVideo = ambientVideoRef.current;
    if (!mainVideo || !guide) return;

    stopAllAudio();
    voiceTriggeredRef.current = false;

    // Preload local Longxiaocheng MP3 immediately so 1.85s cue fires with zero decode latency
    prepareVoiceAudio(guide.audio_url);

    // Permanently mute 1.mp4 so its built-in AI voice track never bleeds through
    mainVideo.pause();
    mainVideo.currentTime = 0;
    mainVideo.muted = true;

    if (ambientVideo) {
      ambientVideo.pause();
      ambientVideo.currentTime = 0;
      ambientVideo.muted = true;
    }

    if (guide.bgm_enabled) {
      try {
        await getBgm().start(guide.bgm_url);
      } catch (err) {
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setIsPlaying(false);
          setIsBlocked(true);
          seekBothToFinalFrame();
          return;
        }
      }
    }

    try {
      await mainVideo.play();
      void ambientVideo?.play().catch(() => {});
      setIsPlaying(true);
      setIsBlocked(false);
      setHasPlayed(true);
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(WELCOME_VOICE_SESSION_KEY, "1");
      }
    } catch (err) {
      stopAllAudio();
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setIsPlaying(false);
        setIsBlocked(true);
        seekBothToFinalFrame();
      }
    }
  }, [getBgm, guide, prepareVoiceAudio, seekBothToFinalFrame, stopAllAudio]);

  useEffect(() => {
    if (!guide || autoAttemptedRef.current) return;
    autoAttemptedRef.current = true;
    const alreadyPlayed =
      typeof window !== "undefined" &&
      Boolean(window.sessionStorage.getItem(WELCOME_VOICE_SESSION_KEY));

    if (!guide.voice_guide_enabled || alreadyPlayed) {
      seekBothToFinalFrame();
      return;
    }
    void startEntrance();
  }, [guide, seekBothToFinalFrame, startEntrance]);

  useEffect(() => {
    return () => {
      stopAllAudio();
    };
  }, [stopAllAudio]);

  const handleVideoTimeUpdate = () => {
    const v = mainVideoRef.current;
    if (!v || !isPlayingRef.current) return;
    if (v.currentTime >= VOICE_TRIGGER_SEC && !voiceTriggeredRef.current) {
      void fireLongxiaochengVoice();
    }
  };

  const handleVideoEnded = () => {
    if (guide?.bgm_enabled) {
      getBgm().swellAndFadeOut();
    }
    setIsPlaying(false);
  };

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#030916] select-none">
      {/* Layer 1: Soft full-screen ambient video glow extending naturally across ultrawide monitors */}
      <video
        ref={ambientVideoRef}
        src={VIDEO_SRC}
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-110 blur-[56px] opacity-35 brightness-75 saturate-125"
      />

      {/* Layer 2: Right-side focal 16:9 cinema projection — muted video, pure instrumental BGM + Longxiaocheng */}
      <button
        type="button"
        onClick={() => void startEntrance()}
        aria-label={isBlocked ? "点击唤醒荒天帝降临" : "点击重演荒天帝降临"}
        className="group absolute inset-y-0 right-0 w-full lg:w-[68%] flex items-center justify-center lg:justify-end overflow-hidden cursor-pointer focus:outline-none"
      >
        <div
          className="relative w-full h-full flex items-center justify-center"
          style={{
            maskImage:
              "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,0.45) 14%, rgba(0,0,0,1) 34%, rgba(0,0,0,1) 90%, rgba(0,0,0,0.35) 100%)",
            WebkitMaskImage:
              "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,0.45) 14%, rgba(0,0,0,1) 34%, rgba(0,0,0,1) 90%, rgba(0,0,0,0.35) 100%)",
          }}
        >
          <video
            ref={mainVideoRef}
            src={VIDEO_SRC}
            muted
            playsInline
            preload="auto"
            onTimeUpdate={handleVideoTimeUpdate}
            onEnded={handleVideoEnded}
            className={`w-full h-full object-contain object-center transition-all duration-1000 ${
              isPlaying
                ? "opacity-100 brightness-105 contrast-105"
                : hasPlayed
                  ? "opacity-92 brightness-95 contrast-105 group-hover:brightness-105"
                  : "opacity-90 brightness-95"
            }`}
          />
        </div>
      </button>

      {/* Atmospheric left-to-right + subtle top/bottom vignette uniting all edges invisibly */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(90deg, rgba(3,9,22,0.98) 0%, rgba(3,9,22,0.9) 28%, rgba(3,9,22,0.48) 46%, rgba(3,9,22,0.0) 68%), linear-gradient(180deg, rgba(3,9,22,0.72) 0%, rgba(3,9,22,0.0) 14%, rgba(3,9,22,0.0) 86%, rgba(3,9,22,0.82) 100%)",
        }}
      />

      {/* Layer 3: Clean Left 3A Game Main-Menu Column */}
      <div className="relative z-10 h-full w-full lg:w-[46%] xl:w-[42%] max-w-[580px] flex flex-col justify-between px-8 sm:px-12 lg:px-14 py-10 lg:py-12">
        <div className="flex items-center gap-3 text-[12.5px] tracking-[0.26em] text-amber-200/75">
          <span className="h-px w-8 bg-gradient-to-r from-amber-300/80 to-transparent" />
          <span>{guide?.subtitle ?? "星河浩瀚 · 个人知识殿堂"}</span>
        </div>

        <div className="space-y-10 my-auto py-4">
          <div className="space-y-5">
            <h1 className="font-editorial text-[46px] sm:text-[54px] font-semibold tracking-[0.18em] text-transparent bg-clip-text bg-gradient-to-b from-amber-50 via-amber-200 to-amber-400/90 leading-none drop-shadow-[0_6px_28px_rgba(251,191,36,0.28)]">
              {guide?.greeting ?? "荒 · 完美世界"}
            </h1>

            <div className="h-px w-28 bg-gradient-to-r from-amber-300/70 via-amber-200/30 to-transparent" />

            {isBlocked && (
              <button
                type="button"
                onClick={() => void startEntrance()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/50 text-[13px] text-amber-100 tracking-[0.18em] animate-pulse transition-all cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-amber-300" />
                轻点唤醒开场声场
              </button>
            )}
          </div>

          <nav aria-label="欢迎页快捷入口" className="group/menu flex flex-col gap-1 max-w-[420px]">
            {MENU_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group relative flex items-center justify-between py-3.5 pl-5 pr-3 transition-all duration-300 group-hover/menu:opacity-45 hover:!opacity-100 cursor-pointer"
              >
                {/* Leading golden vertical sword-glow accent on hover */}
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 -translate-y-1/2 h-2 w-[2px] rounded-full bg-amber-200/35 group-hover:h-8 group-hover:bg-gradient-to-b group-hover:from-amber-100 group-hover:via-amber-300 group-hover:to-amber-500/30 group-hover:shadow-[0_0_16px_rgba(251,191,36,0.9)] transition-all duration-300"
                />

                {/* Subtle horizontal golden wash on hover */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-r-xl bg-gradient-to-r from-amber-400/[0.09] via-amber-300/[0.03] to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                />

                <div className="relative flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 transition-transform duration-300 group-hover:translate-x-2">
                  <span className="font-editorial text-[20px] sm:text-[22px] font-medium tracking-[0.2em] text-slate-100 group-hover:text-amber-100 group-hover:drop-shadow-[0_0_18px_rgba(251,191,36,0.45)] transition-all">
                    {item.title}
                  </span>
                  <span className="text-[12.5px] tracking-[0.08em] text-slate-400/80 group-hover:text-amber-200/80 transition-colors">
                    {item.desc}
                  </span>
                </div>

                <ArrowRight className="relative w-4 h-4 text-amber-300 opacity-0 -translate-x-2 group-hover:opacity-90 group-hover:translate-x-0 transition-all duration-300 shrink-0" />
              </Link>
            ))}
          </nav>
        </div>

        <footer className="flex items-center justify-between gap-4 text-[12px] text-slate-400/90">
          <span>
            已沉淀{" "}
            <strong className="text-amber-200 font-semibold">
              {guide?.wiki_page_count ?? 0}
            </strong>{" "}
            篇知识 · 已珍藏{" "}
            <strong className="text-cyan-300 font-semibold">
              {guide?.video_count ?? 0}
            </strong>{" "}
            条视频
          </span>
          <span className="hidden sm:inline text-slate-500">轻点右侧人物可重演降临</span>
        </footer>
      </div>
    </div>
  );
}
