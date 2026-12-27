// Build the GitHub README demo from docs/demo/raw clips:
//   demo-edited.mp4  full 1280x800 24fps walkthrough
//   demo.gif         ~20s highlight loop, auto-tuned to stay under GIF_LIMIT
//   review.jpg       contact sheet for quick visual QA
// Usage: node docs/demo/overview/build_overview.mjs   (set FFMPEG env to a custom ffmpeg path if needed)
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.resolve(ROOT, "../raw");
const FF = process.env.FFMPEG || "ffmpeg";
const GIF_LIMIT = 8 * 1024 * 1024;

const run = (args) => execFileSync(FF, ["-hide_banner", "-loglevel", "error", "-y", ...args.map(String)]);
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, "segments.json"), "utf8"));

function cut(segments, out) {
  const clips = segments.map(([file, start, duration], i) => {
    const clip = path.join(ROOT, `clip-${String(i).padStart(2, "0")}.mp4`);
    run(["-ss", start, "-i", path.join(RAW, file), "-t", duration, "-an", "-map_metadata", "-1",
      "-vf", "fps=24,scale=1280:800:flags=lanczos", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", clip]);
    return clip;
  });
  const manifest = path.join(ROOT, "concat.txt");
  fs.writeFileSync(manifest, clips.map((c) => `file '${c.replace(/\\/g, "/")}'`).join("\n"), "utf8");
  run(["-f", "concat", "-safe", "0", "-i", manifest, "-c", "copy", "-movflags", "+faststart", out]);
  clips.forEach((c) => fs.rmSync(c));
  fs.rmSync(manifest);
}

const video = path.join(ROOT, "demo-edited.mp4");
cut(plan.video, video);
console.log("video done");

// The animated starfield changes every pixel each frame, so dithering is disabled to keep LZW effective.
const highlight = path.join(ROOT, "gif-source.mp4");
cut(plan.gif, highlight);
const palette = path.join(ROOT, "palette.png");
const gif = path.join(ROOT, "demo.gif");
let gifInfo;
for (const [fps, width, colors] of [[10, 960, 96], [10, 900, 80], [8, 900, 64], [8, 800, 64]]) {
  const scale = `fps=${fps},scale=${width}:-2:flags=lanczos`;
  run(["-i", highlight, "-vf", `${scale},palettegen=max_colors=${colors}:stats_mode=full`, "-frames:v", "1", palette]);
  run(["-i", highlight, "-i", palette, "-lavfi", `${scale}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`, "-loop", "0", gif]);
  const bytes = fs.statSync(gif).size;
  gifInfo = { fps, width, colors, bytes };
  console.log(`gif ${width}px ${fps}fps ${colors}c -> ${(bytes / 1048576).toFixed(2)} MB`);
  if (bytes <= GIF_LIMIT) break;
}
fs.rmSync(palette);
fs.rmSync(highlight);

run(["-i", video, "-vf", "fps=1/3.5,scale=426:-2,tile=4x3:padding=6:color=0x0b1220", "-frames:v", "1", path.join(ROOT, "review.jpg")]);

const probe = spawnSync(FF, ["-hide_banner", "-i", video], { encoding: "utf8" }).stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
const duration = Number(probe[1]) * 3600 + Number(probe[2]) * 60 + Number(probe[3]);
const meta = {
  video: { width: 1280, height: 800, fps: 24, duration_seconds: +duration.toFixed(2), bytes: fs.statSync(video).size },
  gif: { ...gifInfo, duration_seconds: +plan.gif.reduce((a, s) => a + s[2], 0).toFixed(1), loop: 0 },
};
fs.writeFileSync(path.join(ROOT, "gif-metadata.json"), JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta, null, 2));
