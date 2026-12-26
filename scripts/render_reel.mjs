#!/usr/bin/env node
/**
 * Assemble a 1080x1920 (9:16) Facebook Reel MP4 from scenes, voiceover, and ASS captions.
 * Usage: node /scripts/render_reel.mjs --job-dir /data/reels/job_1 [--keep-temp]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const TARGET_WIDTH = 1080;
const TARGET_HEIGHT = 1920;
const TARGET_FPS = 30;
const MAX_REEL_SECONDS = 90.0;
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm"]);

function runCmd(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString() : err.message;
    throw new Error(`Command failed: ${bin} ${args.join(" ")}\n${stderr}`);
  }
}

function getAudioDuration(audioPath) {
  const out = runCmd("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    audioPath,
  ]);
  const duration = parseFloat(out.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Invalid audio duration (${out.trim()}) for ${audioPath}`);
  }
  return Math.min(duration, MAX_REEL_SECONDS);
}

function findScenes(jobDir) {
  const files = fs.readdirSync(jobDir).sort();
  const scenes = files
    .filter((f) => f.startsWith("scene_"))
    .filter((f) => {
      const ext = path.extname(f).toLowerCase();
      return IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext);
    })
    .map((f) => path.join(jobDir, f));

  if (scenes.length === 0) {
    throw new Error(`No scene_* media files found in ${jobDir}`);
  }
  return scenes;
}

function buildSceneClip(scenePath, outPath, duration, index) {
  const ext = path.extname(scenePath).toLowerCase();
  const frames = Math.max(1, Math.ceil(duration * TARGET_FPS));

  if (IMAGE_EXTS.has(ext)) {
    const zoomExpr =
      index % 2 === 0
        ? "min(zoom+0.0012,1.15)"
        : "if(lte(zoom,1.0),1.15,max(1.0,zoom-0.0012))";

    const vf = [
      `scale=${TARGET_WIDTH}:${TARGET_HEIGHT}:force_original_aspect_ratio=increase`,
      `crop=${TARGET_WIDTH}:${TARGET_HEIGHT}`,
      `zoompan=z='${zoomExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${TARGET_WIDTH}x${TARGET_HEIGHT}:fps=${TARGET_FPS}`,
      "setsar=1",
      "format=yuv420p",
    ].join(",");

    runCmd("ffmpeg", [
      "-y",
      "-loop", "1",
      "-i", scenePath,
      "-t", duration.toFixed(3),
      "-vf", vf,
      "-an",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      outPath,
    ]);
  } else {
    const vf = [
      `scale=${TARGET_WIDTH}:${TARGET_HEIGHT}:force_original_aspect_ratio=increase`,
      `crop=${TARGET_WIDTH}:${TARGET_HEIGHT}`,
      `fps=${TARGET_FPS}`,
      "setsar=1",
      "format=yuv420p",
    ].join(",");

    runCmd("ffmpeg", [
      "-y",
      "-stream_loop", "-1",
      "-i", scenePath,
      "-t", duration.toFixed(3),
      "-vf", vf,
      "-an",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      outPath,
    ]);
  }
}

function escapeFilterPath(filePath) {
  return path.resolve(filePath).replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function assembleReel(jobDir, keepTemp = false) {
  const audioPath = path.join(jobDir, "audio.mp3");
  if (!fs.existsSync(audioPath)) {
    throw new Error(`Missing voiceover file: ${audioPath}`);
  }

  const captionsPath = path.join(jobDir, "captions.ass");
  const bgmPath = path.join(jobDir, "bgm.mp3");
  const outputPath = path.join(jobDir, "output.mp4");

  const scenes = findScenes(jobDir);
  const totalDuration = getAudioDuration(audioPath);
  const sceneDuration = totalDuration / scenes.length;

  const tempDir = path.join(jobDir, "_tmp_clips");
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    const concatLines = [];
    for (let i = 0; i < scenes.length; i++) {
      const clipPath = path.join(tempDir, `clip_${String(i).padStart(3, "0")}.mp4`);
      buildSceneClip(scenes[i], clipPath, sceneDuration, i);
      const safeClip = clipPath.replace(/\\/g, "/").replace(/'/g, "'\\''");
      concatLines.push(`file '${safeClip}'`);
    }

    const concatListPath = path.join(tempDir, "concat.txt");
    fs.writeFileSync(concatListPath, concatLines.join("\n") + "\n", "utf8");

    const mergedVideoPath = path.join(tempDir, "merged_video.mp4");
    runCmd("ffmpeg", [
      "-y",
      "-f", "concat", "-safe", "0",
      "-i", concatListPath,
      "-c", "copy",
      mergedVideoPath,
    ]);

    const args = ["-y", "-i", mergedVideoPath, "-i", audioPath];
    const hasBgm = fs.existsSync(bgmPath);
    if (hasBgm) {
      args.push("-stream_loop", "-1", "-i", bgmPath);
    }

    const vfFilters = ["fade=t=in:st=0:d=0.3"];
    if (fs.existsSync(captionsPath)) {
      const escapedAss = escapeFilterPath(captionsPath);
      vfFilters.push(`ass='${escapedAss}':fontsdir='/usr/share/fonts'`);
    }
    vfFilters.push("format=yuv420p");
    const vfChain = vfFilters.join(",");

    if (hasBgm) {
      const filterComplex =
        `[0:v]${vfChain}[vout];` +
        `[1:a]volume=1.0[vo];` +
        `[2:a]volume=0.12[bg];` +
        `[vo][bg]amix=inputs=2:duration=first:dropout_transition=2[aout]`;
      args.push("-filter_complex", filterComplex, "-map", "[vout]", "-map", "[aout]");
    } else {
      args.push("-vf", vfChain, "-map", "0:v:0", "-map", "1:a:0");
    }

    args.push(
      "-t", totalDuration.toFixed(3),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2",
      "-movflags", "+faststart",
      outputPath
    );

    runCmd("ffmpeg", args);
    return outputPath;
  } finally {
    if (!keepTemp && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

function parseArgs(argv) {
  let jobDir = null;
  let keepTemp = false;
  let cleanupScenes = false;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--job-dir" && argv[i + 1]) {
      jobDir = argv[++i];
    } else if (argv[i] === "--keep-temp") {
      keepTemp = true;
    } else if (argv[i] === "--cleanup-scenes") {
      cleanupScenes = true;
    }
  }
  if (!jobDir) {
    throw new Error("Missing required --job-dir argument");
  }
  return { jobDir, keepTemp, cleanupScenes };
}

try {
  const { jobDir, keepTemp, cleanupScenes } = parseArgs(process.argv);
  const out = assembleReel(jobDir, keepTemp);
  if (cleanupScenes) {
    for (const file of fs.readdirSync(jobDir)) {
      if (file.startsWith("scene_")) {
        fs.rmSync(path.join(jobDir, file), { force: true });
      }
    }
  }
  console.log(out);
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
