#!/usr/bin/env node
// Packs plugin/skills/<name>/ into dist/<name>-skill.zip for claude.ai (Customize > Skills > Upload a skill).
// The zip must hold the skill folder itself at the top level (entry-online/SKILL.md), not SKILL.md alone.
// Usage: node scripts/build-skill.js
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SKILLS = path.join(ROOT, 'plugin', 'skills');
const DIST = path.join(ROOT, 'dist');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function listFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push({ name: r + '/', dir: true }, ...listFiles(path.join(dir, e.name), r));
    else out.push({ name: r, data: fs.readFileSync(path.join(dir, e.name)) });
  }
  return out;
}

function zip(entries) {
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed timestamp: same input, same zip
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.dir ? Buffer.alloc(0) : e.data;
    const packed = e.dir ? raw : zlib.deflateRawSync(raw, { level: 9 });
    const method = e.dir ? 0 : 8;
    const crc = e.dir ? 0 : crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(packed.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, packed);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(packed.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(e.dir ? 0x10 : 0, 38); // external attrs: directory flag
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function build() {
  const built = [];
  fs.mkdirSync(DIST, { recursive: true });
  for (const name of fs.readdirSync(SKILLS)) {
    const dir = path.join(SKILLS, name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    const out = path.join(DIST, `${name}-skill.zip`);
    fs.writeFileSync(out, zip([{ name: name + '/', dir: true }, ...listFiles(dir, name)]));
    built.push(out);
  }
  return built;
}

module.exports = { build, zip, crc32, listFiles };
if (require.main === module) for (const f of build()) console.log('built', f, fs.statSync(f).size + ' bytes');
