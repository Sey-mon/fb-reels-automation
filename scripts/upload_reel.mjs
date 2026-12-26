#!/usr/bin/env node
/**
 * Upload output.mp4 to Meta's rupload.facebook.com endpoint with exact Content-Length.
 * Usage: node /scripts/upload_reel.mjs --job-dir /data/reels/job_1 --upload-url "https://rupload.facebook.com/..."
 */

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  let jobDir = null;
  let uploadUrl = null;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--job-dir" && argv[i + 1]) {
      jobDir = argv[++i];
    } else if (argv[i] === "--upload-url" && argv[i + 1]) {
      uploadUrl = argv[++i];
    }
  }
  if (!jobDir || !uploadUrl) {
    throw new Error("Missing required --job-dir or --upload-url argument");
  }
  return { jobDir, uploadUrl };
}

async function main() {
  const { jobDir, uploadUrl } = parseArgs(process.argv);
  const token = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!token) {
    throw new Error("FB_PAGE_ACCESS_TOKEN environment variable is not set");
  }

  const filePath = path.join(jobDir, "output.mp4");
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing rendered video: ${filePath}`);
  }

  const buf = fs.readFileSync(filePath);
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `OAuth ${token}`,
      offset: "0",
      file_size: String(buf.length),
      "Content-Length": String(buf.length),
      "Content-Type": "application/octet-stream",
    },
    body: buf,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Upload failed (${res.status}): ${text}`);
  }

  console.log(text);
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
