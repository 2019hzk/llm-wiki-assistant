"use client";

/**
 * Epic Xianxia / Perfect World (D minor pentatonic) cinematic soundtrack engine
 * with stereo hall reverb, war-drum impacts, brass sub-drone, lush string swell,
 * pentatonic bell/guzheng harmonics, custom local MP3 support, and live AnalyserNode
 * energy readout for the sine-wave pulse visualizer.
 */

function createHallImpulse(ctx: AudioContext, durationSec = 3.0): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.3) * Math.min(1, i / (rate * 0.03));
      const white = Math.random() * 2 - 1;
      lp = lp * 0.7 + white * 0.3;
      data[i] = lp * env;
    }
  }
  return impulse;
}

export class CinematicBgmPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private customAudio: HTMLAudioElement | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;

  async start(customBgmUrl?: string | null): Promise<void> {
    this.stopImmediate();
    if (typeof window === "undefined") return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      const resumed = await Promise.race([
        ctx.resume().then(() => ctx.state === "running"),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 180)),
      ]);
      if (!resumed) {
        void ctx.close().catch(() => {});
        throw new DOMException("Browser blocked autoplay", "NotAllowedError");
      }
    }
    this.ctx = ctx;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.76;
    this.analyser = analyser;
    this.freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    const master = ctx.createGain();
    const now = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.55, now + 0.45);
    master.connect(analyser);
    analyser.connect(ctx.destination);
    this.masterGain = master;
    this.active = true;

    if (customBgmUrl) {
      const ok = await this.tryAttachCustomAudio(ctx, master, customBgmUrl);
      if (ok) return;
    }
    this.scheduleXianxiaEpicScore(ctx, master, now);
  }

  private async tryAttachCustomAudio(
    ctx: AudioContext,
    master: GainNode,
    url: string
  ): Promise<boolean> {
    try {
      const audio = new Audio(url);
      audio.crossOrigin = "anonymous";
      audio.loop = true;
      const src = ctx.createMediaElementSource(audio);
      src.connect(master);
      await audio.play();
      this.customAudio = audio;
      return true;
    } catch {
      return false;
    }
  }

  private scheduleXianxiaEpicScore(ctx: AudioContext, master: GainNode, now: number): void {
    const convolver = ctx.createConvolver();
    convolver.buffer = createHallImpulse(ctx, 3.0);

    const wet = ctx.createGain();
    wet.gain.setValueAtTime(0.46, now);
    convolver.connect(wet);
    wet.connect(master);

    const dry = ctx.createGain();
    dry.gain.setValueAtTime(0.66, now);
    dry.connect(master);

    const routeBus = (node: AudioNode) => {
      node.connect(dry);
      node.connect(convolver);
    };

    // 1. War drum impacts (震天战鼓) at opening, mid-accent, and climax
    this.scheduleWarDrum(ctx, now + 0.03, 0.95, routeBus);
    this.scheduleWarDrum(ctx, now + 2.55, 0.72, routeBus);

    // 2. Deep bronze gong shimmer + ancient horn brass drone (D1 + D2 + A2)
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = "lowpass";
    hornFilter.Q.setValueAtTime(2.0, now);
    hornFilter.frequency.setValueAtTime(110, now);
    hornFilter.frequency.exponentialRampToValueAtTime(780, now + 0.85);
    hornFilter.frequency.exponentialRampToValueAtTime(280, now + 2.4);
    hornFilter.frequency.exponentialRampToValueAtTime(560, now + 4.1);
    hornFilter.frequency.exponentialRampToValueAtTime(130, now + 7.5);

    const hornGain = ctx.createGain();
    hornGain.gain.setValueAtTime(0.0001, now);
    hornGain.gain.linearRampToValueAtTime(0.32, now + 0.55);
    hornGain.gain.linearRampToValueAtTime(0.24, now + 4.2);
    hornGain.connect(hornFilter);
    routeBus(hornFilter);

    const droneSpecs: Array<{ freq: number; type: OscillatorType; detune: number; vol: number }> = [
      { freq: 36.71, type: "sine", detune: 0, vol: 0.8 }, // D1 sub
      { freq: 73.42, type: "sawtooth", detune: -8, vol: 0.34 }, // D2 horn L
      { freq: 73.42, type: "sawtooth", detune: 8, vol: 0.34 }, // D2 horn R
      { freq: 110.0, type: "sawtooth", detune: 4, vol: 0.22 }, // A2 heroic fifth
    ];
    for (const spec of droneSpecs) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(spec.freq, now);
      osc.detune.setValueAtTime(spec.detune, now);
      g.gain.setValueAtTime(spec.vol, now);
      osc.connect(g);
      g.connect(hornGain);
      osc.start(now);
      osc.stop(now + 9.0);
    }

    // 3. Pentatonic xianxia grand string ensemble (D minor pentatonic: D-F-G-A-C)
    const chords: Array<{ start: number; dur: number; notes: number[] }> = [
      { start: 0.08, dur: 2.8, notes: [146.83, 174.61, 220.0, 293.66] }, // Dm grand
      { start: 2.5, dur: 3.8, notes: [146.83, 220.0, 261.63, 329.63, 440.0] }, // Epic D/A pentatonic soar
    ];
    for (const chord of chords) {
      this.scheduleStrings(ctx, now + chord.start, chord.dur, chord.notes, routeBus);
    }

    // 4. Guzheng / bronze bell ascending pentatonic cascade (D4 -> F4 -> G4 -> A4 -> C5 -> D5)
    const motif: Array<{ at: number; freq: number; peak: number }> = [
      { at: 0.14, freq: 293.66, peak: 0.11 }, // D4
      { at: 0.34, freq: 349.23, peak: 0.1 }, // F4
      { at: 0.56, freq: 392.0, peak: 0.09 }, // G4
      { at: 0.82, freq: 440.0, peak: 0.11 }, // A4
      { at: 2.7, freq: 523.25, peak: 0.09 }, // C5
      { at: 3.1, freq: 587.33, peak: 0.12 }, // D5
      { at: 3.65, freq: 880.0, peak: 0.09 }, // A5 starlight resonance
    ];
    for (const note of motif) {
      this.schedulePluckBell(ctx, now + note.at, note.freq, note.peak, convolver);
    }
  }

  private scheduleWarDrum(
    ctx: AudioContext,
    at: number,
    intensity: number,
    routeBus: (node: AudioNode) => void
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(135, at);
    osc.frequency.exponentialRampToValueAtTime(34, at + 0.48);

    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.75 * intensity, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.9);

    osc.connect(gain);
    routeBus(gain);
    osc.start(at);
    osc.stop(at + 1.0);
  }

  private scheduleStrings(
    ctx: AudioContext,
    startAt: number,
    dur: number,
    notes: number[],
    routeBus: (node: AudioNode) => void
  ): void {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1500, startAt);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startAt);
    env.gain.linearRampToValueAtTime(0.15, startAt + Math.min(0.85, dur * 0.3));
    env.gain.setValueAtTime(0.14, startAt + dur * 0.68);
    env.gain.exponentialRampToValueAtTime(0.0008, startAt + dur + 0.6);

    env.connect(filter);
    routeBus(filter);

    for (const freq of notes) {
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, startAt);
        osc.detune.setValueAtTime(detune, startAt);
        osc.connect(env);
        osc.start(startAt);
        osc.stop(startAt + dur + 0.7);
      }
    }
  }

  private schedulePluckBell(
    ctx: AudioContext,
    at: number,
    freq: number,
    peak: number,
    reverb: ConvolverNode
  ): void {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, at);
    overtone.type = "sine";
    overtone.frequency.setValueAtTime(freq * 2, at);

    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(peak, at + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0005, at + 2.0);

    osc.connect(gain);
    overtone.connect(gain);
    gain.connect(reverb);
    osc.start(at);
    overtone.start(at);
    osc.stop(at + 2.1);
    overtone.stop(at + 2.1);
  }

  getEnergyLevel(): number {
    if (!this.active || !this.analyser || !this.freqBuf) return 0;
    this.analyser.getByteFrequencyData(this.freqBuf);
    let sum = 0;
    const bins = Math.min(48, this.freqBuf.length);
    for (let i = 0; i < bins; i++) {
      sum += this.freqBuf[i] ?? 0;
    }
    return Math.min(1, sum / (bins * 165));
  }

  duckForVoice(): void {
    if (!this.active || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0.28, now + 0.3);
  }

  swellAndFadeOut(): void {
    if (!this.active || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0.5, now + 0.35);
    this.masterGain.gain.exponentialRampToValueAtTime(0.0005, now + 2.2);
    this.stopTimer = setTimeout(() => this.stopImmediate(), 2350);
  }

  pause(): void {
    if (this.customAudio) this.customAudio.pause();
    if (this.ctx && this.ctx.state === "running") {
      void this.ctx.suspend();
    }
  }

  async resume(): Promise<void> {
    if (this.customAudio) await this.customAudio.play().catch(() => {});
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
  }

  stopImmediate(): void {
    this.active = false;
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (this.customAudio) {
      this.customAudio.pause();
      this.customAudio.src = "";
      this.customAudio = null;
    }
    this.analyser = null;
    this.freqBuf = null;
    if (this.ctx) {
      const old = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      void old.close().catch(() => {});
    }
  }
}
