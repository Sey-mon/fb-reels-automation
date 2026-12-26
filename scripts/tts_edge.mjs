#!/usr/bin/env node
/**
 * Generate free neural voiceover (audio.mp3) and word-synced ASS captions (captions.ass)
 * using Microsoft Edge TTS (msedge-tts).
 *
 * Usage: node /scripts/tts_edge.mjs --job-dir /data/reels/job_1 [--voice en-US-AndrewNeural]
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { MsEdgeTTS, OUTPUT_FORMAT } = require("/opt/tts/node_modules/msedge-tts");

function parseArgs(argv) {
  let jobDir = null;
  let voice = "en-US-AndrewNeural";
  let textB64 = null;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--job-dir" && argv[i + 1]) {
      jobDir = argv[++i];
    } else if (argv[i] === "--voice" && argv[i + 1]) {
      voice = argv[++i];
    } else if (argv[i] === "--text-b64" && argv[i + 1]) {
      textB64 = argv[++i];
    }
  }
  if (!jobDir) {
    throw new Error("Missing required --job-dir argument");
  }
  return { jobDir, voice, textB64 };
}

function fmtAssTime(sec) {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function buildAssFromWords(words) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Reel,DejaVu Sans,78,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,2,2,60,60,360,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines = [];
  const chunkSize = 3;
  for (let i = 0; i < words.length; i += chunkSize) {
    const chunk = words.slice(i, i + chunkSize);
    const startSec = chunk[0].start;
    const endSec = Math.max(startSec + 0.25, chunk[chunk.length - 1].end);
    const text = chunk.map((w) => w.word).join(" ").toUpperCase();
    lines.push(`Dialogue: 0,${fmtAssTime(startSec)},${fmtAssTime(endSec)},Reel,,0,0,0,,${text}`);
  }

  return header + lines.join("\n") + "\n";
}

async function main() {
  const { jobDir, voice, textB64 } = parseArgs(process.argv);
  let text = "";
  if (textB64) {
    text = Buffer.from(textB64, "base64").toString("utf8").trim();
  } else {
    const textPath = path.join(jobDir, "voiceover.txt");
    if (!fs.existsSync(textPath)) {
      throw new Error(`Missing ${textPath} and no --text-b64 provided`);
    }
    text = fs.readFileSync(textPath, "utf8").trim();
  }
  if (!text) {
    throw new Error("Voiceover text is empty");
  }

  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
    wordBoundaryEnabled: true,
  });

  const { audioFilePath, metadataFilePath } = await tts.toFile(jobDir, text);
  const words = [];

  if (metadataFilePath && fs.existsSync(metadataFilePath)) {
    const rawMeta = fs.readFileSync(metadataFilePath, "utf8").trim();
    const extractItems = (obj) => {
      const items = Array.isArray(obj) ? obj : (obj.Metadata || [obj]);
      for (const item of items) {
        if (item.Metadata) {
          extractItems(item.Metadata);
        } else if (item.Type === "WordBoundary" && item.Data?.text?.Text) {
          const start = Number(item.Data.Offset || 0) / 1e7;
          const dur = Number(item.Data.Duration || 2500000) / 1e7;
          words.push({
            word: String(item.Data.text.Text).trim(),
            start,
            end: start + dur,
          });
        }
      }
    };

    try {
      extractItems(JSON.parse(rawMeta));
    } catch {
      for (const line of rawMeta.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          extractItems(JSON.parse(line));
        } catch {
          // Ignore non-JSON lines
        }
      }
    }
    fs.rmSync(metadataFilePath, { force: true });
  }

  const audioPath = path.join(jobDir, "audio.mp3");
  if (audioFilePath !== audioPath) {
    fs.renameSync(audioFilePath, audioPath);
  }

  const captionsPath = path.join(jobDir, "captions.ass");
  fs.writeFileSync(captionsPath, buildAssFromWords(words), "utf8");

  console.log(JSON.stringify({ audioPath, captionsPath, wordCount: words.length }));
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
