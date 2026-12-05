// Sound conversion for the web: Entry's web player does not reliably play wav files, so sounds are
// converted to mp3. The Entry offline app ships its own ffmpeg (with libmp3lame) — use that one.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawnSync } = require('child_process');
const { findEntryExe, appRoot } = require('./launcher');

let cached;
function findFfmpeg() {
  if (cached !== undefined) return cached;
  const cands = [];
  if (process.env.ENTRY_FFMPEG) cands.push(process.env.ENTRY_FFMPEG);
  const exe = findEntryExe();
  if (exe) {
    const app = appRoot(exe);
    const res = app ? path.join(app, 'Contents', 'Resources') : path.join(path.dirname(exe), 'resources');
    const base = path.join(res, 'app.asar.unpacked', 'node_modules', '@ffmpeg-installer');
    try {
      for (const d of fs.readdirSync(base)) {
        if (d.startsWith(process.platform)) cands.push(path.join(base, d, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
      }
    } catch (e) {}
  }
  cached = cands.find((c) => {
    try {
      return fs.statSync(c).isFile();
    } catch (e) {
      return false;
    }
  }) || null;
  if (!cached) {
    const r = spawnSync('ffmpeg', ['-version'], { windowsHide: true });
    if (!r.error && r.status === 0) cached = 'ffmpeg';
  }
  return cached;
}

const isMp3 = (file) => path.extname(String(file)).toLowerCase() === '.mp3';

// Convert any audio file to mp3 (128 kbps, 44.1 kHz). Returns the output path.
function toMp3(src, outPath) {
  const ff = findFfmpeg();
  if (!ff) return Promise.reject(new Error('mp3 변환기(ffmpeg)를 찾지 못했습니다. 엔트리 오프라인 설치 폴더를 찾지 못했거나 ffmpeg가 없습니다. 환경변수 ENTRY_FFMPEG로 ffmpeg 경로를 지정하세요.'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  return new Promise((resolve, reject) => {
    execFile(ff, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vn', '-ar', '44100', '-codec:a', 'libmp3lame', '-b:a', '128k', outPath], { windowsHide: true, timeout: 180000 }, (err, so, se) => {
      if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        return reject(new Error(`mp3 변환 실패 (${path.basename(src)}): ${String(se || (err && err.message) || '').trim().slice(0, 300)}`));
      }
      resolve(outPath);
    });
  });
}

// Convert to a fresh temp folder, keeping the base name (Entry names the sound after the file).
async function toTempMp3(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-mcp-mp3-'));
  return toMp3(src, path.join(dir, path.basename(src, path.extname(src)) + '.mp3'));
}

function cleanupTemp(file) {
  try {
    const dir = path.dirname(file);
    if (path.basename(dir).startsWith('entry-mcp-mp3-')) fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {}
}

module.exports = { findFfmpeg, toMp3, toTempMp3, cleanupTemp, isMp3 };
