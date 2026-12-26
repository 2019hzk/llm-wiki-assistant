"use client";

import { useEffect, useRef } from "react";
import type { SkyThemeMode } from "@/api/client";

type ResolvedPeriod = "day" | "dusk" | "night";

function resolvePeriod(mode: SkyThemeMode): ResolvedPeriod {
  if (mode === "day" || mode === "dusk" || mode === "night") return mode;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  // 06:00 (360) ~ 17:30 (1050) -> day
  // 17:30 (1050) ~ 21:00 (1260) -> dusk (晚霞火烧云)
  // 21:00 (1260) ~ 06:00 (360) -> night (银河极光、弯月与林间萤火虫)
  if (mins >= 360 && mins < 1050) return "day";
  if (mins >= 1050 && mins < 1260) return "dusk";
  return "night";
}

interface SkyParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  depth: number;
  hue: number;
  pulsePhase: number;
  isHub: boolean;
}

interface NightStar {
  xRatio: number;
  yRatio: number;
  size: number;
  phase: number;
}

interface Firefly {
  x: number;
  y: number;
  baseY: number;
  vx: number;
  phase: number;
  size: number;
}

interface CloudPuff {
  dx: number;
  dy: number;
  rx: number;
  ry: number;
}

interface Cloud {
  x: number;
  y: number;
  speed: number;
  scale: number;
  opacity: number;
  puffs: CloudPuff[];
}

interface TreeItem {
  xRatio: number;
  height: number;
  width: number;
  layers: number;
  phase: number;
  layerIdx: number;
}

interface DistantBird {
  x: number;
  y: number;
  vx: number;
  vy: number;
  wingPhase: number;
  scale: number;
}

interface CometSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  size: number;
  hue: number;
}

interface FastMeteor {
  t: number;
  speedT: number;
  p0x: number;
  p0y: number;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  hue: number;
  delayFrames: number;
  trail: Array<{ x: number; y: number }>;
}

interface AscensionOrb {
  x: number;
  y: number;
  vy: number;
  swirlPhase: number;
  swirlAmp: number;
  size: number;
  alpha: number;
  hue: number;
}

interface GlyphParticle {
  charIdx: number;
  tx: number;
  ty: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  hue: number;
  alpha: number;
  born: boolean;
}

interface BurstRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  hue: number;
}

interface SynapticPulse {
  fromIdx: number;
  toIdx: number;
  progress: number;
  speed: number;
  hue: number;
}

function bezierPoint(
  t: number,
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number
) {
  const u = 1 - t;
  return {
    x: u * u * p0x + 2 * u * t * p1x + t * t * p2x,
    y: u * u * p0y + 2 * u * t * p1y + t * t * p2y,
  };
}

interface NeuralParticleCanvasProps {
  skyTitle?: string;
  skyTheme?: SkyThemeMode;
  celebrationSeq?: number;
}

export function NeuralParticleCanvas({
  skyTitle = "完美世界",
  skyTheme = "auto",
  celebrationSeq = 0,
}: NeuralParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const titleRef = useRef(skyTitle);
  const themeRef = useRef<SkyThemeMode>(skyTheme);
  const triggerCelebrateFnRef = useRef<(() => void) | null>(null);
  const restartTitleFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    themeRef.current = skyTheme;
  }, [skyTheme]);

  useEffect(() => {
    const clean = (skyTitle || "完美世界").trim() || "完美世界";
    if (titleRef.current !== clean) {
      titleRef.current = clean;
      restartTitleFnRef.current?.();
    }
  }, [skyTitle]);

  useEffect(() => {
    if (celebrationSeq > 0) {
      triggerCelebrateFnRef.current?.();
    }
  }, [celebrationSeq]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const particles: SkyParticle[] = [];
    const nightStars: NightStar[] = [];
    const fireflies: Firefly[] = [];
    const clouds: Cloud[] = [];
    const trees: TreeItem[] = [];
    const birds: DistantBird[] = [];
    const sparks: CometSpark[] = [];
    const pulses: SynapticPulse[] = [];
    const rings: BurstRing[] = [];
    const celebrationMeteors: FastMeteor[] = [];
    const ascensionOrbs: AscensionOrb[] = [];

    // Golden Ascension Pillar timer (frames remaining, max 230 frames ~3.8s)
    let pillarFrames = 0;
    const PILLAR_MAX_FRAMES = 230;

    // Ambient Upper-Right Fast Shooting Star
    let ambientComet: FastMeteor | null = null;
    let ambientCooldown = 20;

    const createUpperRightMeteor = (delayFrames = 0, customStartXRatio?: number, hue = 192): FastMeteor => {
      const startX = width * (customStartXRatio ?? (0.48 + Math.random() * 0.15));
      const startY = -20;
      const ctrlX = startX + width * (0.22 + Math.random() * 0.08);
      const ctrlY = height * (0.04 + Math.random() * 0.05);
      const endX = Math.min(width + 130, startX + width * (0.48 + Math.random() * 0.16));
      const endY = height * (0.28 + Math.random() * 0.14);

      return {
        t: 0,
        speedT: 0.017 + Math.random() * 0.0045,
        p0x: startX,
        p0y: startY,
        p1x: ctrlX,
        p1y: ctrlY,
        p2x: endX,
        p2y: endY,
        hue,
        delayFrames,
        trail: [],
      };
    };

    // === Celebration Trigger: Golden Ascension Pillar + 15-Meteor Shower ===
    const startCelebration = () => {
      pillarFrames = PILLAR_MAX_FRAMES;
      const valleyX = width * 0.51;
      const valleyY = height * 0.9;

      // Valley ground shockwaves
      rings.push({ x: valleyX, y: valleyY, radius: 10, maxRadius: 320, alpha: 1.0, hue: 46 });
      rings.push({ x: valleyX, y: valleyY, radius: 4, maxRadius: 200, alpha: 0.85, hue: 165 });

      // 110 spiraling golden-emerald spirit orbs shooting from the valley to the zenith!
      for (let i = 0; i < 110; i++) {
        ascensionOrbs.push({
          x: valleyX + (Math.random() - 0.5) * 44,
          y: valleyY + Math.random() * 60,
          vy: -(4.8 + Math.random() * 7.5),
          swirlPhase: Math.random() * Math.PI * 2,
          swirlAmp: 8 + Math.random() * 38,
          size: 1.5 + Math.random() * 2.8,
          alpha: 0.95,
          hue: Math.random() > 0.3 ? 46 : 165,
        });
      }

      // Barrage of 15 golden & ice-cyan celebration meteors across the whole sky!
      for (let m = 0; m < 15; m++) {
        const startRatio = 0.05 + (m / 15) * 0.78 + (Math.random() - 0.5) * 0.05;
        const mHue = m % 2 === 0 ? 46 : 190;
        celebrationMeteors.push(createUpperRightMeteor(m * 11, startRatio, mHue));
      }
    };
    triggerCelebrateFnRef.current = startCelebration;

    // === Dynamic Sky Title ("完美世界" or custom motto) Particle Choreography ===
    let glyphParticles: GlyphParticle[] = [];
    let charCenters: Array<{ x: number; y: number }> = [];
    let currentChars: string[] = Array.from(titleRef.current || "完美世界");
    let titleCenterX = 0;
    let titleCenterY = 82;
    let titleFontSize = 54;
    let titleSpacing = 88;
    let titlePhase: "assembling" | "hold" | "pop" | "dissolve" | "pause" = "assembling";
    let phaseTimer = 0;
    let revealedCharIdx = -1;
    let popScale = 1;
    let popAlpha = 1;

    const buildTitleGlyphParticles = () => {
      glyphParticles = [];
      charCenters = [];
      if (width < 320) return;

      currentChars = Array.from((titleRef.current || "完美世界").trim() || "完美世界").slice(0, 10);
      const count = currentChars.length;

      // Auto-scale font size & spacing for longer inscriptions
      const scaleFactor = count <= 4 ? 1 : Math.max(0.62, 4.2 / count);
      titleFontSize = Math.round((width < 768 ? 38 : 54) * scaleFactor);
      titleSpacing = Math.round((width < 768 ? 56 : 88) * scaleFactor);
      titleCenterX = width * 0.5;
      titleCenterY = 82;

      const off = document.createElement("canvas");
      const offW = titleFontSize * 2 + 40;
      const offH = titleFontSize + 40;
      off.width = offW;
      off.height = offH;
      const octx = off.getContext("2d");
      if (!octx) return;

      const step = width < 768 ? 3 : 2;
      const midIdx = (count - 1) / 2;

      for (let cIdx = 0; cIdx < count; cIdx++) {
        octx.clearRect(0, 0, offW, offH);
        octx.fillStyle = "#ffffff";
        octx.font = `700 ${titleFontSize}px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif`;
        octx.textAlign = "center";
        octx.textBaseline = "middle";

        const localCx = offW * 0.5;
        const localCy = offH * 0.5;
        octx.fillText(currentChars[cIdx] ?? "", localCx, localCy);

        const worldCx = titleCenterX + (cIdx - midIdx) * titleSpacing;
        const worldCy = titleCenterY;
        charCenters.push({ x: worldCx, y: worldCy });

        const img = octx.getImageData(0, 0, offW, offH).data;
        for (let y = 0; y < offH; y += step) {
          for (let x = 0; x < offW; x += step) {
            const alpha = img[(y * offW + x) * 4 + 3] ?? 0;
            if (alpha > 135) {
              const tx = worldCx + (x - localCx);
              const ty = worldCy + (y - localCy);
              glyphParticles.push({
                charIdx: cIdx,
                tx,
                ty,
                x: worldCx,
                y: worldCy,
                vx: 0,
                vy: 0,
                size: 1.3 + Math.random() * 0.85,
                hue: Math.random() > 0.28 ? 45 : 190,
                alpha: 0,
                born: false,
              });
            }
          }
        }
      }
    };

    const triggerCharExplosion = (cIdx: number) => {
      const center = charCenters[cIdx];
      if (!center) return;

      rings.push({ x: center.x, y: center.y, radius: 4, maxRadius: 110, alpha: 0.95, hue: 46 });
      rings.push({ x: center.x, y: center.y, radius: 2, maxRadius: 72, alpha: 0.75, hue: 190 });

      for (let s = 0; s < 42; s++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2.2 + Math.random() * 6.2;
        sparks.push({
          x: center.x,
          y: center.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          alpha: 1,
          size: 1.3 + Math.random() * 2.1,
          hue: Math.random() > 0.35 ? 45 : 190,
        });
      }

      for (let i = 0; i < glyphParticles.length; i++) {
        const gp = glyphParticles[i]!;
        if (gp.charIdx === cIdx) {
          const ang = Math.random() * Math.PI * 2;
          const burstDist = 8 + Math.random() * 30;
          const burstSpd = 4.5 + Math.random() * 8.2;
          gp.x = center.x + Math.cos(ang) * burstDist;
          gp.y = center.y + Math.sin(ang) * burstDist;
          gp.vx = Math.cos(ang) * burstSpd;
          gp.vy = Math.sin(ang) * burstSpd;
          gp.alpha = 1;
          gp.born = true;
        }
      }
    };

    const restartTitleCycle = () => {
      buildTitleGlyphParticles();
      titlePhase = "assembling";
      phaseTimer = 0;
      revealedCharIdx = -1;
      popScale = 1;
      popAlpha = 1;
    };
    restartTitleFnRef.current = restartTitleCycle;

    const mouse = { x: -9999, y: -9999, active: false };

    const initScene = () => {
      particles.length = 0;
      nightStars.length = 0;
      fireflies.length = 0;
      clouds.length = 0;
      trees.length = 0;
      birds.length = 0;

      const area = width * height;
      const pCount = Math.min(200, Math.max(110, Math.floor(area / 7500)));
      const hues = [188, 198, 162, 48];
      for (let i = 0; i < pCount; i++) {
        const depth = 0.4 + Math.random() * 0.6;
        const isHub = Math.random() < 0.06;
        const speed = (0.55 + Math.random() * 1.05) * depth;
        const angle = Math.random() * Math.PI * 2;
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height * 0.92,
          vx: Math.cos(angle) * speed + 0.16 * depth,
          vy: Math.sin(angle) * speed - 0.1 * depth,
          radius: isHub ? (2.4 + Math.random() * 1.3) * depth : (1.1 + Math.random() * 1.7) * depth,
          depth,
          hue: hues[Math.floor(Math.random() * hues.length)] ?? 188,
          pulsePhase: Math.random() * Math.PI * 2,
          isHub,
        });
      }

      // 165 Twinkling stars for Night mode (and subtle dusk zenith stars)
      for (let s = 0; s < 165; s++) {
        nightStars.push({
          xRatio: Math.random(),
          yRatio: Math.random() * 0.72,
          size: 0.6 + Math.random() * 1.5,
          phase: Math.random() * Math.PI * 2,
        });
      }

      // 38 Warm Forest Fireflies for Night mode
      for (let f = 0; f < 38; f++) {
        const by = height * (0.73 + Math.random() * 0.24);
        fireflies.push({
          x: Math.random() * width,
          y: by,
          baseY: by,
          vx: (Math.random() - 0.5) * 0.65,
          phase: Math.random() * Math.PI * 2,
          size: 1.6 + Math.random() * 1.8,
        });
      }

      const cloudCount = 6;
      for (let c = 0; c < cloudCount; c++) {
        const puffs: CloudPuff[] = [];
        const puffNum = 5 + Math.floor(Math.random() * 4);
        for (let p = 0; p < puffNum; p++) {
          const offsetRatio = p / (puffNum - 1) - 0.5;
          puffs.push({
            dx: offsetRatio * (135 + Math.random() * 45),
            dy: Math.abs(offsetRatio) * 18 + (Math.random() - 0.5) * 12,
            rx: 44 + (1 - Math.abs(offsetRatio)) * 40 + Math.random() * 16,
            ry: 22 + (1 - Math.abs(offsetRatio)) * 20 + Math.random() * 10,
          });
        }
        clouds.push({
          x: (c / cloudCount) * (width + 360) - 180,
          y: height * (0.26 + (c % 3) * 0.11 + Math.random() * 0.04),
          speed: 0.18 + Math.random() * 0.25,
          scale: 0.72 + Math.random() * 0.5,
          opacity: 0.34 + Math.random() * 0.2,
          puffs,
        });
      }

      for (let b = 0; b < 5; b++) {
        birds.push({
          x: width * (0.12 + b * 0.045 + Math.random() * 0.02),
          y: height * (0.58 + (b % 2) * 0.025 + Math.random() * 0.02),
          vx: 0.45 + Math.random() * 0.2,
          vy: -0.04 + Math.random() * 0.08,
          wingPhase: b * 0.9,
          scale: 0.75 + (b % 3) * 0.2,
        });
      }

      const treeCount = Math.max(28, Math.floor(width / 38));
      for (let t = 0; t < treeCount; t++) {
        const xRatio = t / treeCount + (Math.random() - 0.5) * 0.025;
        if (xRatio > 0.44 && xRatio < 0.58 && Math.random() < 0.78) continue;
        const layerIdx = Math.random() > 0.45 ? 1 : 0;
        trees.push({
          xRatio,
          height: (layerIdx === 1 ? 46 : 30) + Math.random() * (layerIdx === 1 ? 38 : 22),
          width: (layerIdx === 1 ? 18 : 13) + Math.random() * 10,
          layers: 3 + Math.floor(Math.random() * 2),
          phase: Math.random() * Math.PI * 2,
          layerIdx,
        });
      }

      ambientComet = createUpperRightMeteor();
      restartTitleCycle();
    };

    const farMountainY = (x: number) => {
      const nx = x / Math.max(1, width);
      return (
        height * 0.71 -
        Math.sin(nx * Math.PI * 2.2 + 0.4) * (height * 0.085) -
        Math.sin(nx * Math.PI * 5.5 + 1.2) * (height * 0.032) -
        Math.cos(nx * Math.PI * 11.0) * (height * 0.012)
      );
    };

    const midMountainY = (x: number) => {
      const nx = x / Math.max(1, width);
      const valleyDip = Math.exp(-((nx - 0.51) ** 2) / 0.018) * (height * 0.075);
      return (
        height * 0.79 -
        Math.sin(nx * Math.PI * 1.8 + 2.1) * (height * 0.065) -
        Math.cos(nx * Math.PI * 4.6 + 0.7) * (height * 0.026) +
        valleyDip
      );
    };

    const nearFoothillY = (x: number) => {
      const nx = x / Math.max(1, width);
      const valleyDip = Math.exp(-((nx - 0.51) ** 2) / 0.022) * (height * 0.09);
      return (
        height * 0.875 -
        Math.cos(nx * Math.PI * 1.6 - 0.5) * (height * 0.055) -
        Math.sin(nx * Math.PI * 3.8 + 1.4) * (height * 0.018) +
        valleyDip
      );
    };

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initScene();
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const onMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (mx >= 0 && mx <= width && my >= 0 && my <= height) {
        mouse.x = mx;
        mouse.y = my;
        mouse.active = true;
      } else {
        mouse.active = false;
      }
    };

    const onMouseLeave = () => {
      mouse.active = false;
    };

    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (mx >= 0 && mx <= width && my >= 0 && my <= height) {
        rings.push({ x: mx, y: my, radius: 8, maxRadius: 240, alpha: 0.75, hue: 190 });
        if (!ambientComet) {
          ambientComet = createUpperRightMeteor();
        }
        if (my < 165 && titlePhase === "pause") {
          restartTitleCycle();
        }
      }
    };

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("mouseleave", onMouseLeave);
    window.addEventListener("click", onClick);

    let tick = 0;
    const LINK_DIST = 160;
    const LINK_DIST_SQ = LINK_DIST * LINK_DIST;
    const MOUSE_DIST = 235;

    const drawPineTree = (
      baseX: number,
      baseY: number,
      w: number,
      h: number,
      layers: number,
      sway: number,
      fill: string,
      rim: string
    ) => {
      ctx.fillStyle = "#041216";
      ctx.fillRect(baseX - 1.5, baseY - h * 0.22, 3, h * 0.26);

      for (let l = 0; l < layers; l++) {
        const progress = l / layers;
        const layerSway = sway * (0.35 + progress * 0.65);
        const topY = baseY - h * (0.48 + progress * 0.52);
        const botY = baseY - h * (0.14 + progress * 0.46);
        const halfW = w * (1 - progress * 0.52);

        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(baseX + layerSway, topY);
        ctx.lineTo(baseX - halfW + layerSway * 0.4, botY);
        ctx.lineTo(baseX + halfW + layerSway * 0.4, botY);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = rim;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(baseX + layerSway, topY);
        ctx.lineTo(baseX + halfW + layerSway * 0.4, botY);
        ctx.stroke();
      }
    };

    const updateAndDrawMeteor = (m: FastMeteor): boolean => {
      if (m.delayFrames > 0) {
        m.delayFrames--;
        return true;
      }
      const accelSpeed = m.speedT * (1 + m.t * 0.65);
      m.t += accelSpeed;
      const pos = bezierPoint(m.t, m.p0x, m.p0y, m.p1x, m.p1y, m.p2x, m.p2y);

      if (m.t <= 1.05) {
        m.trail.unshift({ x: pos.x, y: pos.y });
        for (let s = 0; s < 2; s++) {
          sparks.push({
            x: pos.x + (Math.random() - 0.5) * 8,
            y: pos.y + (Math.random() - 0.5) * 8,
            vx: -1.5 - Math.random() * 2.0,
            vy: -0.5 - Math.random() * 1.1,
            alpha: 0.92,
            size: 1.0 + Math.random() * 1.9,
            hue: m.hue,
          });
        }
      } else if (m.trail.length > 0) {
        m.trail.splice(Math.max(0, m.trail.length - 5), 5);
      }

      if (m.trail.length > 52) m.trail.length = 52;

      const len = m.trail.length;
      if (len > 2) {
        ctx.lineCap = "round";
        for (let i = 0; i < len - 1; i++) {
          const ratio = 1 - i / len;
          const ease = ratio * ratio;
          const p1 = m.trail[i]!;
          const p2 = m.trail[i + 1]!;
          const spread = (1 - ratio) * 13;

          ctx.strokeStyle =
            m.hue === 46
              ? `rgba(251, 191, 36, ${ease * 0.45})`
              : `rgba(56, 189, 248, ${ease * 0.42})`;
          ctx.lineWidth = Math.max(2, ratio * 24);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();

          ctx.strokeStyle = `rgba(253, 224, 71, ${ease * 0.42})`;
          ctx.lineWidth = Math.max(1, ratio * 8);
          ctx.beginPath();
          ctx.moveTo(p1.x + spread * 0.3, p1.y - spread);
          ctx.lineTo(p2.x + spread * 0.3, p2.y - spread);
          ctx.stroke();

          ctx.strokeStyle =
            m.hue === 46
              ? `rgba(254, 240, 138, ${ratio * 0.9})`
              : `rgba(103, 232, 249, ${ratio * 0.88})`;
          ctx.lineWidth = Math.max(1.2, ratio * 7.5);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();

          ctx.strokeStyle = `rgba(255, 255, 255, ${Math.pow(ratio, 0.65) * 0.98})`;
          ctx.lineWidth = Math.max(1, ratio * 3.6);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }

      if (m.t <= 1.05) {
        const hx = pos.x;
        const hy = pos.y;
        const outerBloom = ctx.createRadialGradient(hx, hy, 0, hx, hy, 62);
        outerBloom.addColorStop(0, "rgba(255, 255, 255, 1)");
        outerBloom.addColorStop(0.2, "rgba(254, 240, 138, 0.95)");
        outerBloom.addColorStop(
          0.48,
          m.hue === 46 ? "rgba(251, 191, 36, 0.65)" : "rgba(56, 189, 248, 0.65)"
        );
        outerBloom.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = outerBloom;
        ctx.beginPath();
        ctx.arc(hx, hy, 62, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(hx - 60, hy);
        ctx.lineTo(hx + 60, hy);
        ctx.moveTo(hx, hy - 30);
        ctx.lineTo(hx, hy + 30);
        ctx.stroke();
      }

      return !(m.t > 1.05 && m.trail.length <= 2);
    };

    const render = () => {
      tick += 0.02;
      const period = resolvePeriod(themeRef.current);

      // =========================================================
      // 1. FOUR-TIME-OF-DAY CELESTIAL SKY (白昼晴空 / 傍晚火烧云 / 深夜银河弯月)
      // =========================================================
      ctx.globalCompositeOperation = "source-over";
      const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.88);
      if (period === "day") {
        skyGrad.addColorStop(0, "#04132c");
        skyGrad.addColorStop(0.24, "#0d356b");
        skyGrad.addColorStop(0.55, "#1f6fb2");
        skyGrad.addColorStop(0.8, "#52b2d8");
        skyGrad.addColorStop(1, "#a5e4de");
      } else if (period === "dusk") {
        // Makoto Shinkai Sunset Twilight (橘粉晚霞火烧云)
        skyGrad.addColorStop(0, "#120c34");
        skyGrad.addColorStop(0.26, "#3b155e");
        skyGrad.addColorStop(0.52, "#9d174d");
        skyGrad.addColorStop(0.76, "#ea580c");
        skyGrad.addColorStop(0.92, "#fb923c");
        skyGrad.addColorStop(1, "#fde047");
      } else {
        // Deep Starry Night & Aurora Abyss (深夜璀璨银河极光)
        skyGrad.addColorStop(0, "#01040d");
        skyGrad.addColorStop(0.35, "#040d21");
        skyGrad.addColorStop(0.7, "#071b34");
        skyGrad.addColorStop(1, "#0b2e46");
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, width, height);

      // Night / Dusk Stars
      if (period === "night" || period === "dusk") {
        const starBaseAlpha = period === "night" ? 0.9 : 0.35;
        for (let s = 0; s < nightStars.length; s++) {
          const st = nightStars[s]!;
          if (period === "dusk" && st.yRatio > 0.38) continue;
          const tw = 0.45 + 0.55 * Math.sin(tick * 2.5 + st.phase);
          ctx.fillStyle = `rgba(240, 249, 255, ${starBaseAlpha * tw})`;
          ctx.beginPath();
          ctx.arc(st.xRatio * width, st.yRatio * height, st.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Night Mode: Flowing Northern Lights / Milky Way Aurora + Glowing Crescent Moon!
      if (period === "night") {
        ctx.globalCompositeOperation = "lighter";
        // Flowing Aurora Ribbon
        for (let band = 0; band < 2; band++) {
          const baseH = height * (0.18 + band * 0.11);
          const aGrad = ctx.createLinearGradient(0, baseH - 90, 0, baseH + 110);
          aGrad.addColorStop(0, "rgba(16, 185, 129, 0)");
          aGrad.addColorStop(
            0.5,
            band === 0 ? "rgba(16, 185, 129, 0.18)" : "rgba(99, 102, 241, 0.14)"
          );
          aGrad.addColorStop(1, "rgba(6, 182, 212, 0)");
          ctx.fillStyle = aGrad;
          ctx.beginPath();
          ctx.moveTo(0, baseH + 120);
          for (let x = 0; x <= width; x += 24) {
            const wy =
              baseH +
              Math.sin(x * 0.0035 + tick * (0.45 + band * 0.2)) * 34 +
              Math.cos(x * 0.007 - tick * 0.3) * 16;
            ctx.lineTo(x, wy - 70);
          }
          ctx.lineTo(width, baseH + 120);
          ctx.closePath();
          ctx.fill();
        }

        // Glowing Crescent Moon in Upper-Left Sky
        const moonX = width * 0.13;
        const moonY = height * 0.14;
        const moonR = 26;
        const moonHalo = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, 95);
        moonHalo.addColorStop(0, "rgba(254, 249, 195, 0.45)");
        moonHalo.addColorStop(0.45, "rgba(186, 230, 253, 0.15)");
        moonHalo.addColorStop(1, "rgba(186, 230, 253, 0)");
        ctx.fillStyle = moonHalo;
        ctx.beginPath();
        ctx.arc(moonX, moonY, 95, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalCompositeOperation = "source-over";
        // Draw crescent via offscreen mask so background stars aren't awkwardly cut
        ctx.save();
        ctx.fillStyle = "#fef9c3";
        ctx.shadowColor = "rgba(254, 240, 138, 0.8)";
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0.25 * Math.PI, 1.35 * Math.PI, false);
        ctx.quadraticCurveTo(
          moonX - moonR * 0.15,
          moonY + moonR * 0.1,
          moonX + Math.cos(0.25 * Math.PI) * moonR,
          moonY + Math.sin(0.25 * Math.PI) * moonR
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // =========================================================
      // 2. CLOUDS & BIRDS (Day = White Clouds, Dusk = 火烧云, Night = Faint Mist)
      // =========================================================
      ctx.globalCompositeOperation = "source-over";
      for (let c = 0; c < clouds.length; c++) {
        const cl = clouds[c]!;
        cl.x += cl.speed;
        if (cl.x - 240 * cl.scale > width) {
          cl.x = -240 * cl.scale;
        }
        const mult = period === "night" ? 0.22 : period === "dusk" ? 1.15 : 1.0;

        for (let p = 0; p < cl.puffs.length; p++) {
          const pf = cl.puffs[p]!;
          const px = cl.x + pf.dx * cl.scale;
          const py = cl.y + pf.dy * cl.scale;
          const rx = pf.rx * cl.scale;

          const cGrad = ctx.createRadialGradient(px, py - rx * 0.2, rx * 0.1, px, py, rx);
          if (period === "dusk") {
            // Blazing Makoto Shinkai Sunset 火烧云!
            cGrad.addColorStop(0, `rgba(254, 215, 170, ${cl.opacity * mult})`);
            cGrad.addColorStop(0.48, `rgba(251, 113, 133, ${cl.opacity * 0.72})`);
            cGrad.addColorStop(1, "rgba(157, 23, 77, 0)");
          } else if (period === "night") {
            cGrad.addColorStop(0, `rgba(148, 163, 184, ${cl.opacity * mult})`);
            cGrad.addColorStop(1, "rgba(15, 23, 42, 0)");
          } else {
            cGrad.addColorStop(0, `rgba(255, 255, 255, ${cl.opacity})`);
            cGrad.addColorStop(0.55, `rgba(240, 249, 255, ${cl.opacity * 0.52})`);
            cGrad.addColorStop(1, "rgba(224, 242, 254, 0)");
          }
          ctx.fillStyle = cGrad;
          ctx.beginPath();
          ctx.arc(px, py, rx, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (period !== "night") {
        ctx.strokeStyle =
          period === "dusk" ? "rgba(49, 16, 47, 0.75)" : "rgba(240, 249, 255, 0.72)";
        ctx.lineWidth = 1.3;
        for (let b = 0; b < birds.length; b++) {
          const bd = birds[b]!;
          bd.x += bd.vx;
          bd.y += bd.vy + Math.sin(tick * 1.5 + b) * 0.08;
          bd.wingPhase += 0.14;
          if (bd.x > width + 40) {
            bd.x = -40;
            bd.y = height * (0.56 + Math.random() * 0.07);
          }
          const wingY = Math.sin(bd.wingPhase) * 4.5 * bd.scale;
          const span = 7.5 * bd.scale;
          ctx.beginPath();
          ctx.moveTo(bd.x - span, bd.y - wingY);
          ctx.quadraticCurveTo(bd.x - span * 0.4, bd.y - 2.5 * bd.scale, bd.x, bd.y);
          ctx.quadraticCurveTo(
            bd.x + span * 0.4,
            bd.y - 2.5 * bd.scale,
            bd.x + span,
            bd.y - wingY
          );
          ctx.stroke();
        }
      }

      // =========================================================
      // 3. AMBIENT UPPER-RIGHT METEOR & CELEBRATION METEOR SHOWER
      // =========================================================
      ctx.globalCompositeOperation = "lighter";
      if (ambientComet) {
        const alive = updateAndDrawMeteor(ambientComet);
        if (!alive) {
          ambientComet = null;
          ambientCooldown = 65 + Math.floor(Math.random() * 55);
        }
      } else {
        ambientCooldown--;
        if (ambientCooldown <= 0) {
          ambientComet = createUpperRightMeteor();
        }
      }

      for (let cm = celebrationMeteors.length - 1; cm >= 0; cm--) {
        const alive = updateAndDrawMeteor(celebrationMeteors[cm]!);
        if (!alive) {
          celebrationMeteors.splice(cm, 1);
        }
      }

      // =========================================================
      // 4. GOLDEN SPIRIT ASCENSION PILLAR (入库成功：山川灵气光柱直冲云霄)
      // =========================================================
      if (pillarFrames > 0) {
        pillarFrames--;
        const lifeRatio = 1 - pillarFrames / PILLAR_MAX_FRAMES;
        // Envelope: shoots up rapidly in first 15%, blazes brightly, fades smoothly in last 30%
        const env =
          lifeRatio < 0.15
            ? lifeRatio / 0.15
            : lifeRatio > 0.7
            ? (1 - lifeRatio) / 0.3
            : 1.0;

        const pillarX = width * 0.51;
        const beamW = 85 * env;

        const outerPillar = ctx.createLinearGradient(pillarX - beamW, 0, pillarX + beamW, 0);
        outerPillar.addColorStop(0, "rgba(251, 191, 36, 0)");
        outerPillar.addColorStop(0.3, `rgba(16, 185, 129, ${0.28 * env})`);
        outerPillar.addColorStop(0.5, `rgba(254, 240, 138, ${0.82 * env})`);
        outerPillar.addColorStop(0.7, `rgba(16, 185, 129, ${0.28 * env})`);
        outerPillar.addColorStop(1, "rgba(251, 191, 36, 0)");
        ctx.fillStyle = outerPillar;
        ctx.fillRect(pillarX - beamW, 0, beamW * 2, height * 0.92);

        // Blinding inner white-gold laser core
        const coreW = Math.max(4, 18 * env);
        const innerCore = ctx.createLinearGradient(pillarX - coreW, 0, pillarX + coreW, 0);
        innerCore.addColorStop(0, "rgba(255, 255, 255, 0)");
        innerCore.addColorStop(0.5, `rgba(255, 255, 255, ${0.95 * env})`);
        innerCore.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = innerCore;
        ctx.fillRect(pillarX - coreW, 0, coreW * 2, height * 0.92);
      }

      // Spiraling Ascension Spirit Orbs
      for (let ao = ascensionOrbs.length - 1; ao >= 0; ao--) {
        const orb = ascensionOrbs[ao]!;
        orb.y += orb.vy;
        orb.swirlPhase += 0.14;
        orb.alpha *= 0.992;
        const drawX = width * 0.51 + Math.sin(orb.swirlPhase) * orb.swirlAmp;
        if (orb.y < -30 || orb.alpha < 0.04) {
          ascensionOrbs.splice(ao, 1);
          continue;
        }
        const g = ctx.createRadialGradient(drawX, orb.y, 0, drawX, orb.y, orb.size * 4);
        g.addColorStop(0, `hsla(${orb.hue}, 100%, 92%, ${orb.alpha})`);
        g.addColorStop(0.5, `hsla(${orb.hue}, 95%, 65%, ${orb.alpha * 0.5})`);
        g.addColorStop(1, `hsla(${orb.hue}, 95%, 60%, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(drawX, orb.y, orb.size * 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // =========================================================
      // 5. DYNAMIC SKY INSCRIPTION ("完美世界" or custom motto)
      // =========================================================
      phaseTimer++;
      const totalChars = currentChars.length;
      const assembleEndFrame = 10 + Math.max(0, totalChars - 1) * 42 + 48;

      if (titlePhase === "assembling") {
        const targetChar = Math.floor((phaseTimer - 10) / 42);
        if (targetChar >= 0 && targetChar < totalChars && targetChar > revealedCharIdx) {
          revealedCharIdx = targetChar;
          triggerCharExplosion(revealedCharIdx);
        }
        if (phaseTimer > assembleEndFrame) {
          titlePhase = "hold";
          phaseTimer = 0;
        }
      } else if (titlePhase === "hold") {
        if (phaseTimer > 40) {
          titlePhase = "pop";
          phaseTimer = 0;
          rings.push({
            x: titleCenterX,
            y: titleCenterY,
            radius: 15,
            maxRadius: 280,
            alpha: 0.9,
            hue: 45,
          });
        }
      } else if (titlePhase === "pop") {
        const p = Math.min(1, phaseTimer / 28);
        popScale = 1 + 0.36 * Math.sin(p * (Math.PI * 0.68));
        if (phaseTimer >= 28) {
          titlePhase = "dissolve";
          phaseTimer = 0;
          for (let i = 0; i < glyphParticles.length; i++) {
            const gp = glyphParticles[i]!;
            const dx = gp.x - titleCenterX;
            const dy = gp.y - titleCenterY;
            const dist = Math.max(8, Math.hypot(dx, dy));
            const randAng = Math.random() * Math.PI * 2;
            const speed = 1.8 + Math.random() * 5.2;
            gp.vx = (dx / dist) * (2.2 + Math.random() * 3.5) + Math.cos(randAng) * speed * 0.45;
            gp.vy =
              (dy / dist) * (1.8 + Math.random() * 3.0) +
              Math.sin(randAng) * speed * 0.45 -
              1.2;
          }
        }
      } else if (titlePhase === "dissolve") {
        popAlpha = Math.max(0, 1 - phaseTimer / 68);
        if (phaseTimer >= 72) {
          titlePhase = "pause";
          phaseTimer = 0;
        }
      } else if (titlePhase === "pause") {
        if (phaseTimer >= 110) {
          restartTitleCycle();
        }
      }

      if (titlePhase !== "pause" && glyphParticles.length > 0) {
        ctx.globalCompositeOperation = "source-over";
        const auraAlpha = titlePhase === "dissolve" ? popAlpha * 0.38 : 0.38;
        const halfSpan = Math.max(240, (totalChars * titleSpacing) * 0.65);
        const backGlow = ctx.createRadialGradient(
          titleCenterX,
          titleCenterY,
          10,
          titleCenterX,
          titleCenterY,
          halfSpan
        );
        backGlow.addColorStop(0, `rgba(4, 18, 42, ${auraAlpha})`);
        backGlow.addColorStop(1, "rgba(4, 18, 42, 0)");
        ctx.fillStyle = backGlow;
        ctx.fillRect(titleCenterX - halfSpan, titleCenterY - 90, halfSpan * 2, 180);

        ctx.globalCompositeOperation = "lighter";

        for (let i = 0; i < glyphParticles.length; i++) {
          const gp = glyphParticles[i]!;
          if (!gp.born) continue;

          if (titlePhase === "assembling" || titlePhase === "hold") {
            const dx = gp.tx - gp.x;
            const dy = gp.ty - gp.y;
            gp.vx = gp.vx * 0.78 + dx * 0.14;
            gp.vy = gp.vy * 0.78 + dy * 0.14;
            gp.x += gp.vx;
            gp.y += gp.vy;
          } else if (titlePhase === "pop") {
            gp.x = titleCenterX + (gp.tx - titleCenterX) * popScale;
            gp.y = titleCenterY + (gp.ty - titleCenterY) * popScale;
          } else if (titlePhase === "dissolve") {
            gp.vy -= 0.025;
            gp.vx *= 0.975;
            gp.vy *= 0.975;
            gp.x += gp.vx;
            gp.y += gp.vy;
          }

          const finalAlpha = titlePhase === "dissolve" ? gp.alpha * popAlpha : gp.alpha;
          if (finalAlpha <= 0.02) continue;

          const shimmer = 0.8 + 0.2 * Math.sin(tick * 8 + i * 0.7);
          const drawSize = titlePhase === "pop" ? gp.size * 1.28 : gp.size;

          ctx.fillStyle = `hsla(${gp.hue}, 100%, 82%, ${finalAlpha * shimmer})`;
          ctx.beginPath();
          ctx.arc(gp.x, gp.y, drawSize, 0, Math.PI * 2);
          ctx.fill();
        }

        if (titlePhase === "hold" || titlePhase === "pop") {
          const midIdx = (totalChars - 1) / 2;
          ctx.save();
          ctx.translate(titleCenterX, titleCenterY);
          ctx.scale(popScale, popScale);
          ctx.font = `700 ${titleFontSize}px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.shadowColor = "rgba(253, 224, 71, 0.9)";
          ctx.shadowBlur = titlePhase === "pop" ? 28 : 16;
          ctx.fillStyle =
            titlePhase === "pop"
              ? "rgba(255, 252, 235, 0.95)"
              : `rgba(255, 248, 220, ${Math.min(0.75, phaseTimer / 25)})`;

          for (let cIdx = 0; cIdx < totalChars; cIdx++) {
            ctx.fillText(currentChars[cIdx] ?? "", (cIdx - midIdx) * titleSpacing, 0);
          }

          if (titlePhase === "hold") {
            const spanW = totalChars * titleSpacing * 0.65;
            const sweepX = -spanW + (phaseTimer / 40) * (spanW * 2);
            const beam = ctx.createRadialGradient(sweepX, 0, 0, sweepX, 0, 75);
            beam.addColorStop(0, "rgba(255, 255, 255, 0.85)");
            beam.addColorStop(0.5, "rgba(253, 224, 71, 0.35)");
            beam.addColorStop(1, "rgba(253, 224, 71, 0)");
            ctx.fillStyle = beam;
            ctx.beginPath();
            ctx.arc(sweepX, 0, 75, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }

      // Sparks & Shockwave Rings
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i]!;
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vx *= 0.96;
        sp.vy *= 0.96;
        sp.alpha *= 0.955;
        if (sp.alpha < 0.03) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.fillStyle = `hsla(${sp.hue}, 100%, 85%, ${sp.alpha})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let r = rings.length - 1; r >= 0; r--) {
        const rg = rings[r]!;
        rg.radius += (rg.maxRadius - rg.radius) * 0.12 + 2.2;
        rg.alpha *= 0.93;
        if (rg.radius >= rg.maxRadius || rg.alpha < 0.02) {
          rings.splice(r, 1);
          continue;
        }
        ctx.strokeStyle = `hsla(${rg.hue}, 100%, 82%, ${rg.alpha})`;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // =========================================================
      // 6. LAYERED MOUNTAINS, MIST, RIVER & TREES (Adapts to Day / Dusk / Night!)
      // =========================================================
      ctx.globalCompositeOperation = "source-over";

      const farGrad = ctx.createLinearGradient(0, height * 0.6, 0, height);
      if (period === "dusk") {
        farGrad.addColorStop(0, "#4c1d57");
        farGrad.addColorStop(0.6, "#7c2d64");
        farGrad.addColorStop(1, "#c25953");
      } else if (period === "night") {
        farGrad.addColorStop(0, "#0b1d36");
        farGrad.addColorStop(1, "#123252");
      } else {
        farGrad.addColorStop(0, "#24577d");
        farGrad.addColorStop(0.55, "#3b7ea1");
        farGrad.addColorStop(1, "#6fb4cb");
      }
      ctx.fillStyle = farGrad;
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let x = 0; x <= width; x += 12) ctx.lineTo(x, farMountainY(x));
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();

      const mist1 = ctx.createLinearGradient(0, height * 0.7, 0, height * 0.84);
      mist1.addColorStop(0, "rgba(255, 255, 255, 0)");
      mist1.addColorStop(
        0.5,
        period === "dusk"
          ? "rgba(253, 186, 116, 0.28)"
          : period === "night"
          ? "rgba(56, 189, 248, 0.14)"
          : "rgba(224, 242, 254, 0.34)"
      );
      mist1.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = mist1;
      ctx.fillRect(0, height * 0.7, width, height * 0.14);

      const midGrad = ctx.createLinearGradient(0, height * 0.72, 0, height);
      if (period === "dusk") {
        midGrad.addColorStop(0, "#31163f");
        midGrad.addColorStop(1, "#1e1029");
      } else if (period === "night") {
        midGrad.addColorStop(0, "#071a2c");
        midGrad.addColorStop(1, "#04101c");
      } else {
        midGrad.addColorStop(0, "#13475c");
        midGrad.addColorStop(1, "#0d313f");
      }
      ctx.fillStyle = midGrad;
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let x = 0; x <= width; x += 10) ctx.lineTo(x, midMountainY(x));
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();

      const midTreeFill =
        period === "dusk" ? "#261132" : period === "night" ? "#051624" : "#0f3d4c";
      const midTreeRim =
        period === "dusk"
          ? "rgba(251, 146, 60, 0.25)"
          : period === "night"
          ? "rgba(52, 211, 153, 0.18)"
          : "rgba(125, 211, 252, 0.22)";

      for (let t = 0; t < trees.length; t++) {
        const tr = trees[t]!;
        if (tr.layerIdx !== 0) continue;
        const tx = tr.xRatio * width;
        const ty = midMountainY(tx) + 4;
        const sway = Math.sin(tick * 1.4 + tr.phase) * 2.2;
        drawPineTree(tx, ty, tr.width, tr.height, tr.layers, sway, midTreeFill, midTreeRim);
      }

      const nearGrad = ctx.createLinearGradient(0, height * 0.8, 0, height);
      if (period === "dusk") {
        nearGrad.addColorStop(0, "#1d0f28");
        nearGrad.addColorStop(1, "#0f0716");
      } else if (period === "night") {
        nearGrad.addColorStop(0, "#041520");
        nearGrad.addColorStop(1, "#020b12");
      } else {
        nearGrad.addColorStop(0, "#0b3338");
        nearGrad.addColorStop(1, "#051b20");
      }
      ctx.fillStyle = nearGrad;
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let x = 0; x <= width; x += 10) ctx.lineTo(x, nearFoothillY(x));
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();

      // Valley River
      const riverTopY = height * 0.84;
      const riverGrad = ctx.createLinearGradient(0, riverTopY, 0, height);
      if (period === "dusk") {
        riverGrad.addColorStop(0, "rgba(253, 224, 71, 0.65)");
        riverGrad.addColorStop(0.5, "rgba(251, 113, 133, 0.5)");
        riverGrad.addColorStop(1, "rgba(157, 23, 77, 0.4)");
      } else if (period === "night") {
        riverGrad.addColorStop(0, "rgba(167, 243, 208, 0.45)");
        riverGrad.addColorStop(0.5, "rgba(56, 189, 248, 0.35)");
        riverGrad.addColorStop(1, "rgba(14, 116, 144, 0.3)");
      } else {
        riverGrad.addColorStop(0, "rgba(125, 211, 252, 0.65)");
        riverGrad.addColorStop(0.5, "rgba(56, 189, 248, 0.45)");
        riverGrad.addColorStop(1, "rgba(20, 184, 166, 0.35)");
      }
      ctx.fillStyle = riverGrad;
      ctx.beginPath();
      for (let y = riverTopY; y <= height; y += 4) {
        const prog = (y - riverTopY) / (height - riverTopY);
        const centerX = width * 0.51 + Math.sin(prog * 4.2 + 0.5) * (width * 0.035);
        const halfRiverW = width * (0.008 + prog * 0.075);
        if (y === riverTopY) ctx.moveTo(centerX - halfRiverW, y);
        else ctx.lineTo(centerX - halfRiverW, y);
      }
      for (let y = height; y >= riverTopY; y -= 4) {
        const prog = (y - riverTopY) / (height - riverTopY);
        const centerX = width * 0.51 + Math.sin(prog * 4.2 + 0.5) * (width * 0.035);
        const halfRiverW = width * (0.008 + prog * 0.075);
        ctx.lineTo(centerX + halfRiverW, y);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle =
        period === "dusk"
          ? "rgba(254, 240, 138, 0.72)"
          : period === "night"
          ? "rgba(167, 243, 208, 0.6)"
          : "rgba(224, 242, 254, 0.65)";
      ctx.lineWidth = 1.2;
      for (let r = 0; r < 14; r++) {
        const prog = ((r / 14) + tick * 0.06) % 1;
        const ry = riverTopY + prog * (height - riverTopY);
        const cx =
          width * 0.51 +
          Math.sin(prog * 4.2 + 0.5) * (width * 0.035) +
          Math.sin(tick * 2 + r) * 8;
        const rw = (4 + prog * 26) * (0.6 + 0.4 * Math.sin(tick * 3 + r));
        ctx.beginPath();
        ctx.moveTo(cx - rw, ry);
        ctx.lineTo(cx + rw, ry);
        ctx.stroke();
      }

      const nearTreeFill =
        period === "dusk" ? "#160a20" : period === "night" ? "#031018" : "#072529";
      const nearTreeRim =
        period === "dusk"
          ? "rgba(253, 186, 116, 0.3)"
          : period === "night"
          ? "rgba(110, 231, 183, 0.24)"
          : "rgba(94, 234, 212, 0.28)";

      for (let t = 0; t < trees.length; t++) {
        const tr = trees[t]!;
        if (tr.layerIdx !== 1) continue;
        const tx = tr.xRatio * width;
        const ty = nearFoothillY(tx) + 8;
        const sway = Math.sin(tick * 1.65 + tr.phase) * 3.6;
        drawPineTree(tx, ty, tr.width, tr.height, tr.layers, sway, nearTreeFill, nearTreeRim);
      }

      // =========================================================
      // 7. FOREST FIREFLIES IN NIGHT MODE (深夜林间萤火虫)
      // =========================================================
      ctx.globalCompositeOperation = "lighter";
      if (period === "night") {
        for (let f = 0; f < fireflies.length; f++) {
          const ff = fireflies[f]!;
          ff.phase += 0.05;
          ff.x += ff.vx + Math.sin(tick + f) * 0.25;
          ff.y = ff.baseY + Math.sin(ff.phase * 0.8) * 16;
          if (ff.x < 0) ff.x = width;
          if (ff.x > width) ff.x = 0;

          const blink = Math.max(0, Math.sin(ff.phase));
          const fg = ctx.createRadialGradient(ff.x, ff.y, 0, ff.x, ff.y, ff.size * 5.5);
          fg.addColorStop(0, `rgba(217, 249, 157, ${0.95 * blink})`);
          fg.addColorStop(0.4, `rgba(132, 204, 22, ${0.45 * blink})`);
          fg.addColorStop(1, "rgba(132, 204, 22, 0)");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(ff.x, ff.y, ff.size * 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // =========================================================
      // 8. CONSTELLATION & NATURE SPIRIT PARTICLES
      // =========================================================
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]!;
        p.pulsePhase += 0.055;
        const curl = Math.sin(p.x * 0.002 + tick * 0.5) * 0.012;
        p.vx += curl * p.depth;

        if (mouse.active) {
          const dx = mouse.x - p.x;
          const dy = mouse.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < MOUSE_DIST && dist > 18) {
            const force = ((MOUSE_DIST - dist) / MOUSE_DIST) * 0.04 * p.depth;
            p.vx += (dx / dist) * force;
            p.vy += (dy / dist) * force;
          }
        }

        const speed = Math.hypot(p.vx, p.vy);
        const maxSpeed = 1.9 * p.depth;
        const minSpeed = 0.45 * p.depth;
        if (speed > maxSpeed) {
          p.vx = (p.vx / speed) * maxSpeed;
          p.vy = (p.vy / speed) * maxSpeed;
        } else if (speed < minSpeed && speed > 0.001) {
          p.vx = (p.vx / speed) * minSpeed;
          p.vy = (p.vy / speed) * minSpeed;
        }

        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -20) p.x = width + 20;
        if (p.x > width + 20) p.x = -20;
        if (p.y < -20) p.y = height + 10;
        if (p.y > height + 20) p.y = -10;
      }

      const lineHue = period === "dusk" ? 32 : 190;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i]!;
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j]!;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < LINK_DIST_SQ) {
            const dist = Math.sqrt(distSq);
            const alpha = (1 - dist / LINK_DIST) * 0.3 * ((a.depth + b.depth) * 0.5);
            ctx.strokeStyle = `hsla(${lineHue}, 95%, 85%, ${alpha})`;
            ctx.lineWidth = a.isHub || b.isHub ? 1.15 : 0.8;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();

            if (pulses.length < 30 && Math.random() < 0.0015) {
              pulses.push({
                fromIdx: i,
                toIdx: j,
                progress: 0,
                speed: 0.022 + Math.random() * 0.026,
                hue: period === "dusk" ? 38 : a.hue,
              });
            }
          }
        }

        if (mouse.active) {
          const mdx = mouse.x - a.x;
          const mdy = mouse.y - a.y;
          const mDist = Math.hypot(mdx, mdy);
          if (mDist < MOUSE_DIST) {
            const mAlpha = (1 - mDist / MOUSE_DIST) * 0.65;
            ctx.strokeStyle =
              period === "dusk"
                ? `rgba(254, 215, 170, ${mAlpha})`
                : `rgba(224, 242, 254, ${mAlpha})`;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.stroke();
          }
        }
      }

      for (let k = pulses.length - 1; k >= 0; k--) {
        const pulse = pulses[k]!;
        const a = particles[pulse.fromIdx];
        const b = particles[pulse.toIdx];
        if (!a || !b) {
          pulses.splice(k, 1);
          continue;
        }
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist > LINK_DIST * 1.3) {
          pulses.splice(k, 1);
          continue;
        }
        pulse.progress += pulse.speed;
        if (pulse.progress >= 1) {
          pulses.splice(k, 1);
          continue;
        }
        const px = a.x + (b.x - a.x) * pulse.progress;
        const py = a.y + (b.y - a.y) * pulse.progress;
        const glow = ctx.createRadialGradient(px, py, 0, px, py, 8);
        glow.addColorStop(0, "rgba(255, 255, 255, 0.95)");
        glow.addColorStop(0.45, `hsla(${pulse.hue}, 95%, 75%, 0.5)`);
        glow.addColorStop(1, `hsla(${pulse.hue}, 95%, 70%, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]!;
        const breathe = 0.78 + Math.sin(p.pulsePhase) * 0.22;
        const glowRadius = p.radius * (p.isHub ? 4.8 : 3.6);
        const drawHue = period === "dusk" ? 36 : p.hue;

        const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowRadius);
        halo.addColorStop(0, `hsla(${drawHue}, 100%, 92%, ${0.85 * p.depth * breathe})`);
        halo.addColorStop(0.4, `hsla(${drawHue}, 95%, 70%, ${0.32 * p.depth * breathe})`);
        halo.addColorStop(1, `hsla(${drawHue}, 95%, 65%, 0)`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * p.depth})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = "source-over";
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationFrameId);
      ro.disconnect();
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseleave", onMouseLeave);
      window.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none z-0"
    />
  );
}
