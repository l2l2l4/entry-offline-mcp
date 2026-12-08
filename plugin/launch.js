#!/usr/bin/env node
// Starts the entry-offline-mcp server for this plugin version (stdio passes straight through).
// The plugin folder holds no server code or node_modules, so npx fetches the matching release from GitHub
// once and reuses its cache afterwards. Runs through `node` so it works the same on Windows (npx.cmd) and macOS.
// ENTRY_MCP_PACKAGE overrides what npx runs (e.g. "entry-offline-mcp@1.5.0" from npm, or a local folder).
'use strict';
const { spawn } = require('child_process');
const { version } = require('./.claude-plugin/plugin.json');

const spec = process.env.ENTRY_MCP_PACKAGE || `https://codeload.github.com/l2l2l4/entry-offline-mcp/tar.gz/refs/tags/v${version}`;
const win = process.platform === 'win32';
// on Windows npx is a .cmd file, which needs a shell; the spec is quoted as one argument
const child = win
  ? spawn(`npx -y "${spec.replace(/"/g, '')}"`, { stdio: 'inherit', shell: true, windowsHide: true })
  : spawn('npx', ['-y', spec], { stdio: 'inherit' });
child.on('error', (e) => {
  process.stderr.write(`[entry plugin] npx를 실행하지 못했습니다 (Node.js 22 이상이 필요합니다): ${e.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code === null ? (signal ? 1 : 0) : code));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
