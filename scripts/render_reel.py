#!/usr/bin/env python3
"""Assemble a 1080x1920 (9:16) Facebook Reel MP4 from scenes, voiceover, and ASS captions."""

import argparse
import glob
import math
import os
import shutil
import subprocess
import sys

TARGET_WIDTH = 1080
TARGET_HEIGHT = 1920
TARGET_FPS = 30
MAX_REEL_SECONDS = 90.0
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")
VIDEO_EXTS = (".mp4", ".mov", ".webm")


def run_cmd(cmd: list[str]) -> subprocess.CompletedProcess:
    """Execute a subprocess and raise a clear error if it fails."""
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {' '.join(cmd)}\n"
            f"STDERR:\n{result.stderr.strip()}"
        )
    return result


def get_audio_duration(audio_path: str) -> float:
    """Return audio duration in seconds using ffprobe, capped at MAX_REEL_SECONDS."""
    res = run_cmd([
        "ffprobe",
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        audio_path,
    ])
    duration = float(res.stdout.strip())
    if duration <= 0:
        raise ValueError(f"Invalid audio duration ({duration}s) for {audio_path}")
    return min(duration, MAX_REEL_SECONDS)


def find_scenes(job_dir: str) -> list[str]:
    """Find sorted scene_* image or video files inside job_dir."""
    candidates = sorted(glob.glob(os.path.join(job_dir, "scene_*")))
    scenes = [
        p for p in candidates
        if os.path.splitext(p)[1].lower() in IMAGE_EXTS + VIDEO_EXTS
    ]
    if not scenes:
        raise FileNotFoundError(
            f"No scene_* media files found in {job_dir}. "
            f"Expected extensions: {IMAGE_EXTS + VIDEO_EXTS}"
        )
    return scenes


def build_scene_clip(scene_path: str, out_path: str, duration: float, index: int) -> None:
    """Render a single 1080x1920 30fps silent clip from an image or video."""
    ext = os.path.splitext(scene_path)[1].lower()
    frames = max(1, int(math.ceil(duration * TARGET_FPS)))

    if ext in IMAGE_EXTS:
        # Alternate zoom-in and zoom-out across scenes for visual variety
        if index % 2 == 0:
            zoom_expr = "min(zoom+0.0012,1.15)"
        else:
            zoom_expr = "if(lte(zoom,1.0),1.15,max(1.0,zoom-0.0012))"

        vf = (
            f"scale=1080:1920:force_original_aspect_ratio=increase,"
            f"crop=1080:1920,"
            f"zoompan=z='{zoom_expr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={frames}:s={TARGET_WIDTH}x{TARGET_HEIGHT}:fps={TARGET_FPS},"
            f"setsar=1,format=yuv420p"
        )
        cmd = [
            "ffmpeg", "-y",
            "-loop", "1",
            "-i", scene_path,
            "-t", f"{duration:.3f}",
            "-vf", vf,
            "-an",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            out_path,
        ]
    else:
        vf = (
            f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=increase,"
            f"crop={TARGET_WIDTH}:{TARGET_HEIGHT},"
            f"fps={TARGET_FPS},setsar=1,format=yuv420p"
        )
        cmd = [
            "ffmpeg", "-y",
            "-stream_loop", "-1",
            "-i", scene_path,
            "-t", f"{duration:.3f}",
            "-vf", vf,
            "-an",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            out_path,
        ]

    run_cmd(cmd)


def escape_ffmpeg_filter_path(path: str) -> str:
    """Escape a file path for FFmpeg's libass filter argument."""
    normalized = os.path.abspath(path).replace("\\", "/")
    return normalized.replace(":", "\\:").replace("'", "\\'")


def assemble_reel(job_dir: str, keep_temp: bool = False) -> str:
    """Assemble final output.mp4 in job_dir and return its path."""
    audio_path = os.path.join(job_dir, "audio.mp3")
    if not os.path.isfile(audio_path):
        raise FileNotFoundError(f"Missing voiceover file: {audio_path}")

    captions_path = os.path.join(job_dir, "captions.ass")
    bgm_path = os.path.join(job_dir, "bgm.mp3")
    output_path = os.path.join(job_dir, "output.mp4")

    scenes = find_scenes(job_dir)
    total_duration = get_audio_duration(audio_path)
    scene_duration = total_duration / len(scenes)

    temp_dir = os.path.join(job_dir, "_tmp_clips")
    os.makedirs(temp_dir, exist_ok=True)

    try:
        concat_list_path = os.path.join(temp_dir, "concat.txt")
        with open(concat_list_path, "w", encoding="utf-8") as f:
            for idx, scene in enumerate(scenes):
                clip_path = os.path.join(temp_dir, f"clip_{idx:03d}.mp4")
                build_scene_clip(scene, clip_path, scene_duration, idx)
                safe_clip = clip_path.replace("\\", "/").replace("'", "'\\''")
                f.write(f"file '{safe_clip}'\n")

        merged_video_path = os.path.join(temp_dir, "merged_video.mp4")
        run_cmd([
            "ffmpeg", "-y",
            "-f", "concat", "-safe", "0",
            "-i", concat_list_path,
            "-c", "copy",
            merged_video_path,
        ])

        cmd = ["ffmpeg", "-y", "-i", merged_video_path, "-i", audio_path]
        has_bgm = os.path.isfile(bgm_path)
        if has_bgm:
            cmd.extend(["-stream_loop", "-1", "-i", bgm_path])

        vf_filters = []
        if os.path.isfile(captions_path):
            escaped_ass = escape_ffmpeg_filter_path(captions_path)
            vf_filters.append(f"ass='{escaped_ass}'")
        vf_filters.append("format=yuv420p")
        vf_chain = ",".join(vf_filters)

        if has_bgm:
            filter_complex = (
                f"[0:v]{vf_chain}[vout];"
                f"[1:a]volume=1.0[vo];"
                f"[2:a]volume=0.12[bg];"
                f"[vo][bg]amix=inputs=2:duration=first:dropout_transition=2[aout]"
            )
            cmd.extend([
                "-filter_complex", filter_complex,
                "-map", "[vout]",
                "-map", "[aout]",
            ])
        else:
            cmd.extend([
                "-vf", vf_chain,
                "-map", "0:v:0",
                "-map", "1:a:0",
            ])

        cmd.extend([
            "-t", f"{total_duration:.3f}",
            "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2",
            "-movflags", "+faststart",
            output_path,
        ])
        run_cmd(cmd)
        return output_path
    finally:
        if not keep_temp and os.path.isdir(temp_dir):
            shutil.rmtree(temp_dir, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Render a 1080x1920 Facebook Reel MP4.")
    parser.add_argument("--job-dir", required=True, help="Directory containing audio.mp3, scene_*, and optional captions.ass")
    parser.add_argument("--keep-temp", action="store_true", help="Keep intermediate clips for debugging")
    args = parser.parse_args()

    try:
        out = assemble_reel(args.job_dir, keep_temp=args.keep_temp)
        print(out)
        return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
