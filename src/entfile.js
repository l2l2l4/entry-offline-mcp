// Read an Entry .ent file (gzip-compressed tar) without the app: list its files, parse project.json
// and check that every picture/sound the project uses is really inside the file.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Minimal tar reader (ustar + pax/GNU long names), enough for archives written by node-tar.
function parseTar(buf) {
  const files = new Map();
  let off = 0;
  let longName = null;
  let paxPath = null;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    let empty = true;
    for (let i = 0; i < 512; i++) if (h[i] !== 0) { empty = false; break; }
    if (empty) break;
    const str = (a, b) => {
      const s = h.subarray(a, b);
      const z = s.indexOf(0);
      return s.subarray(0, z < 0 ? s.length : z).toString('utf8');
    };
    let name = str(0, 100);
    const size = parseInt(str(124, 136).trim() || '0', 8) || 0;
    const type = h[156] ? String.fromCharCode(h[156]) : '0';
    if (str(257, 263).startsWith('ustar')) {
      const prefix = str(345, 500);
      if (prefix) name = prefix + '/' + name;
    }
    const start = off + 512;
    const data = buf.subarray(start, start + size);
    off = start + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = data.toString('utf8').match(/\d+ path=([^\n]*)\n/);
      paxPath = m ? m[1] : null;
      continue;
    }
    if (type === 'L') {
      const z = data.indexOf(0);
      longName = data.subarray(0, z < 0 ? data.length : z).toString('utf8');
      continue;
    }
    if (type === 'g') continue;
    if (paxPath) name = paxPath;
    else if (longName) name = longName;
    paxPath = null;
    longName = null;
    if (type === '0' || type === '7') files.set(name.replace(/\\/g, '/').replace(/^\.\//, ''), data);
  }
  return files;
}

function readEnt(file) {
  const raw = fs.readFileSync(file);
  const files = parseTar(zlib.gunzipSync(raw));
  const pj = files.get('temp/project.json');
  if (!pj) throw new Error('.ent 안에 temp/project.json이 없습니다: ' + file);
  return { bytes: raw.length, files, project: JSON.parse(pj.toString('utf8')) };
}

// "C:/.../temp/ab/cd/image/x.png" | "temp/ab/cd/image/x.png" -> "temp/ab/cd/image/x.png"; built-in library paths -> null
function tempRel(u) {
  if (typeof u !== 'string') return null;
  const s = u.replace(/\\/g, '/');
  const i = s.search(/(^|\/)temp\//);
  if (i < 0) return null;
  return s.slice(s[i] === '/' ? i + 1 : i);
}
const stemOf = (p) => path.basename(p).replace(/\.[^.]*$/, '');

// Count what the project holds and what the archive is missing / carries for nothing.
function inspectEnt(file) {
  const { bytes, files, project } = readEnt(file);
  const objects = project.objects || [];
  const used = new Set();
  const missing = [];
  let pictures = 0;
  let sounds = 0;
  const nonMp3 = [];
  const bigSounds = [];
  objects.forEach((o) => {
    const sp = o.sprite || {};
    (sp.pictures || []).forEach((p) => {
      pictures++;
      const r = tempRel(p.fileurl);
      if (r) {
        used.add(stemOf(r));
        if (!files.has(r)) missing.push({ object: o.name, picture: p.name, file: r });
      }
      const t = tempRel(p.thumbUrl);
      if (t) used.add(stemOf(t));
    });
    (sp.sounds || []).forEach((s) => {
      sounds++;
      const r = tempRel(s.fileurl || s.path);
      const ext = String(s.ext || path.extname(r || s.fileurl || '') || '').toLowerCase();
      if (ext && ext !== '.mp3') nonMp3.push({ object: o.name, sound: s.name, ext });
      if (r) {
        used.add(stemOf(r));
        const f = files.get(r);
        if (!f) missing.push({ object: o.name, sound: s.name, file: r });
        else if (f.length > 5 * 1024 * 1024) bigSounds.push({ object: o.name, sound: s.name, mb: Math.round((f.length / 1048576) * 10) / 10 });
      }
    });
  });
  let unused = 0;
  let unusedBytes = 0;
  for (const [name, data] of files) {
    if (!name.startsWith('temp/') || name === 'temp/project.json') continue;
    if (!used.has(stemOf(name))) {
      unused++;
      unusedBytes += data.length;
    }
  }
  const vars = project.variables || [];
  const byType = {};
  vars.forEach((v) => (byType[v.variableType || 'variable'] = (byType[v.variableType || 'variable'] || 0) + 1));
  return {
    bytes,
    mb: Math.round((bytes / 1048576) * 10) / 10,
    files: files.size,
    scenes: (project.scenes || []).length,
    objects: objects.length,
    pictures,
    sounds,
    variables: byType,
    listNames: vars.filter((v) => v.variableType === 'list').map((v) => v.name),
    messages: (project.messages || []).length,
    functions: (project.functions || []).length,
    missingFiles: missing,
    unusedFiles: unused,
    unusedMb: Math.round((unusedBytes / 1048576) * 10) / 10,
    nonMp3Sounds: nonMp3,
    bigSounds,
  };
}

// Move files of Entry's temp folder that the open project no longer uses into a backup folder.
// Only files under temp/<xx>/<yy>/(image|thumb|sound)/ are considered; everything else stays.
function pruneTemp(tempRoot, keepStems, backupDir) {
  const keep = new Set(keepStems);
  const moved = [];
  let bytes = 0;
  const walk = (dir, depth) => {
    let ents = [];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3) walk(full, depth + 1);
        continue;
      }
      const rel = path.relative(tempRoot, full).split(path.sep);
      if (rel.length !== 4 || !/^(image|thumb|sound)$/.test(rel[2])) continue;
      if (keep.has(stemOf(e.name))) continue;
      const dest = path.join(backupDir, ...rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const size = fs.statSync(full).size;
      try {
        fs.renameSync(full, dest);
      } catch (err) {
        fs.copyFileSync(full, dest);
        fs.unlinkSync(full);
      }
      moved.push(rel.join('/'));
      bytes += size;
    }
  };
  walk(tempRoot, 0);
  return { moved: moved.length, mb: Math.round((bytes / 1048576) * 10) / 10, backupDir: moved.length ? backupDir : undefined };
}

module.exports = { parseTar, readEnt, inspectEnt, pruneTemp, tempRel };
