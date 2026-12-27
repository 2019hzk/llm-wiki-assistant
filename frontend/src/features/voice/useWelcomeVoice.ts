"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { WelcomeCue, WelcomeGuide } from "@/api/client";
import { CinematicBgmPlayer } from "@/features/voice/cinematicBgm";

export const WELCOME_VOICE_SESSION_KEY = "welcome_voice_played_session";

export type VoicePlayState = "idle" | "loading" | "playing" | "paused" | "blocked" | "ended";

function pickBrowserDeepVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const list = window.speechSynthesis.getVoices();
  const zhList = list.filter((v) => v.lang.toLowerCase().startsWith("zh"));
  return (
    zhList.find((v) => /yunjian|yunxi|kangkang|natural/i.test(v.name)) ??
    zhList[0] ??
    null
  );
}

export function useWelcomeVoice(guide: WelcomeGuide | undefined) {
  const [playState, setPlayState] = useState<VoicePlayState>("idle");
  const [entranceSeq, setEntranceSeq] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceCtxRef = useRef<AudioContext | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceFreqRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const preludeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bgmRef = useRef<CinematicBgmPlayer | null>(null);
  const autoAttemptedRef = useRef(false);

  const getBgm = useCallback(() => {
    if (!bgmRef.current) {
      bgmRef.current = new CinematicBgmPlayer();
    }
    return bgmRef.current;
  }, []);

  const cleanupMedia = useCallback(() => {
    if (preludeTimerRef.current) {
      clearTimeout(preludeTimerRef.current);
      preludeTimerRef.current = null;
    }
    bgmRef.current?.stopImmediate();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current = null;
    }
    voiceAnalyserRef.current = null;
    voiceFreqRef.current = null;
    if (voiceCtxRef.current) {
      const old = voiceCtxRef.current;
      voiceCtxRef.current = null;
      void old.close().catch(() => {});
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const markSessionPlayed = useCallback(() => {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(WELCOME_VOICE_SESSION_KEY, "1");
    }
  }, []);

  const getAudioLevel = useCallback(() => {
    let voiceLevel = 0;
    const analyser = voiceAnalyserRef.current;
    const buf = voiceFreqRef.current;
    if (analyser && buf) {
      analyser.getByteFrequencyData(buf);
      let sum = 0;
      const bins = Math.min(48, buf.length);
      for (let i = 0; i < bins; i++) {
        sum += buf[i] ?? 0;
      }
      voiceLevel = Math.min(1, sum / (bins * 125));
    }
    const bgmLevel = bgmRef.current?.getEnergyLevel() ?? 0;
    return Math.min(1, Math.max(voiceLevel, bgmLevel * 0.9));
  }, []);

  const playWithBrowserFallback = useCallback(
    (cues: WelcomeCue[], bgmEnabled: boolean, bgmUrl?: string | null) => {
      const text = cues.map((c) => c.text).join("");
      if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
        setPlayState("ended");
        return;
      }
      window.speechSynthesis.cancel();
      const zhVoice = pickBrowserDeepVoice();
      if (bgmEnabled) {
        void getBgm().start(bgmUrl).then(() => getBgm().duckForVoice());
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "zh-CN";
      utter.rate = 0.9;
      utter.pitch = 0.84;
      if (zhVoice) utter.voice = zhVoice;
      utter.onstart = () => {
        setPlayState("playing");
        setEntranceSeq((n) => n + 1);
        markSessionPlayed();
      };
      utter.onend = () => {
        setPlayState("ended");
        if (bgmEnabled) getBgm().swellAndFadeOut();
      };
      utter.onerror = (ev) => {
        bgmRef.current?.stopImmediate();
        setPlayState(ev.error === "not-allowed" ? "blocked" : "ended");
      };
      window.speechSynthesis.speak(utter);
    },
    [getBgm, markSessionPlayed]
  );

  const attachVoiceAnalyser = useCallback((audio: HTMLAudioElement) => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const src = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      voiceCtxRef.current = ctx;
      voiceAnalyserRef.current = analyser;
      voiceFreqRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    } catch {
      // Fallback without analyser
    }
  }, []);

  const startPlayback = useCallback(
    async (
      audioUrl: string,
      cues: WelcomeCue[],
      options?: { bgmEnabled?: boolean; bgmUrl?: string | null }
    ) => {
      const bgmEnabled = options?.bgmEnabled ?? guide?.bgm_enabled ?? true;
      const bgmUrl = options?.bgmUrl ?? guide?.bgm_url ?? null;

      cleanupMedia();
      setPlayState("loading");

      try {
        // Direct local static audio (/audio/welcome-huang.mp3): instant zero-cloud load
        const audio = new Audio(audioUrl);
        audio.preload = "auto";
        audioRef.current = audio;
        attachVoiceAnalyser(audio);

        audio.onended = () => {
          setPlayState("ended");
          if (bgmEnabled) {
            getBgm().swellAndFadeOut();
          }
        };

        const launchVoice = async () => {
          if (audioRef.current !== audio) return;
          if (bgmEnabled) getBgm().duckForVoice();
          if (voiceCtxRef.current?.state === "suspended") {
            await voiceCtxRef.current.resume().catch(() => {});
          }
          try {
            await audio.play();
            setPlayState("playing");
            markSessionPlayed();
          } catch (playErr) {
            bgmRef.current?.stopImmediate();
            if (playErr instanceof DOMException && playErr.name === "NotAllowedError") {
              setPlayState("blocked");
              return;
            }
            playWithBrowserFallback(cues, bgmEnabled, bgmUrl);
          }
        };

        if (bgmEnabled) {
          try {
            await getBgm().start(bgmUrl);
            setPlayState("playing");
            setEntranceSeq((n) => n + 1);
            // Sync voice entry right when Huang Tiandi reaches center and turns to face forward (~1.95s)
            preludeTimerRef.current = setTimeout(() => {
              void launchVoice();
            }, 1950);
          } catch (bgmErr) {
            if (bgmErr instanceof DOMException && bgmErr.name === "NotAllowedError") {
              setPlayState("blocked");
              return;
            }
            setEntranceSeq((n) => n + 1);
            preludeTimerRef.current = setTimeout(() => {
              void launchVoice();
            }, 1950);
          }
        } else {
          setEntranceSeq((n) => n + 1);
          preludeTimerRef.current = setTimeout(() => {
            void launchVoice();
          }, 1950);
        }
      } catch {
        playWithBrowserFallback(cues, bgmEnabled, bgmUrl);
      }
    },
    [
      attachVoiceAnalyser,
      cleanupMedia,
      getBgm,
      guide?.bgm_enabled,
      guide?.bgm_url,
      markSessionPlayed,
      playWithBrowserFallback,
    ]
  );

  const triggerReplay = useCallback(async () => {
    if (!guide) return;
    await startPlayback(guide.audio_url, guide.cues, {
      bgmEnabled: guide.bgm_enabled,
      bgmUrl: guide.bgm_url,
    });
  }, [guide, startPlayback]);

  useEffect(() => {
    if (!guide || autoAttemptedRef.current) return;
    autoAttemptedRef.current = true;
    if (!guide.voice_guide_enabled) return;
    if (typeof window !== "undefined" && window.sessionStorage.getItem(WELCOME_VOICE_SESSION_KEY)) {
      return;
    }
    void startPlayback(guide.audio_url, guide.cues, {
      bgmEnabled: guide.bgm_enabled,
      bgmUrl: guide.bgm_url,
    });
  }, [guide, startPlayback]);

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, [cleanupMedia]);

  return {
    playState,
    entranceSeq,
    getAudioLevel,
    triggerReplay,
  };
}
