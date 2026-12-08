#!/usr/bin/env node
// Builds dist/entry-offline-mcp-<version>.mcpb : a one-click Claude Desktop extension (MCP Bundle).
// Usage: node scripts/build-mcpb.js
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const DIST = path.join(ROOT, 'dist');
const STAGE = path.join(DIST, 'mcpb');
const OUT = path.join(DIST, `entry-offline-mcp-${pkg.version}.mcpb`);

function copy(rel) {
  fs.cpSync(path.join(ROOT, rel), path.join(STAGE, rel), { recursive: true });
}

// tool list straight from the server (tools/list over stdio), so the manifest never drifts
function listTools() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js')], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('tools/list timeout')); }, 15000);
    p.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        if (!l.trim()) continue;
        const m = JSON.parse(l);
        if (m.id === 2) {
          clearTimeout(timer); p.kill();
          resolve(m.result.tools.map((t) => ({ name: t.name, description: t.description.split('\n')[0].slice(0, 200) })));
        }
      }
    });
    const send = (o) => p.stdin.write(JSON.stringify(o) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'build', version: '1' } } });
    setTimeout(() => { send({ jsonrpc: '2.0', method: 'notifications/initialized' }); send({ jsonrpc: '2.0', id: 2, method: 'tools/list' }); }, 400);
  });
}

(async () => {
  // the extension's copy of the page helpers must match src/bridge.js
  if (require('./sync-extension').sync()) console.log('updated extension/entry-helper.js');
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  for (const f of ['src', 'extension', 'GUIDE.md', 'GUIDE_STYLE.md', 'README.md', 'CHANGELOG.md', 'LICENSE', 'package.json']) copy(f);
  fs.copyFileSync(path.join(ROOT, 'assets', 'icon.png'), path.join(STAGE, 'icon.png'));

  // production dependencies only
  execSync('npm install --omit=dev --no-audit --no-fund --ignore-scripts', { cwd: STAGE, stdio: 'inherit' });

  const tools = await listTools();
  const manifest = {
    manifest_version: '0.3',
    name: 'entry-offline-mcp',
    display_name: '엔트리 오프라인 MCP',
    version: pkg.version,
    description: 'AI가 내 컴퓨터의 엔트리 오프라인 앱을 직접 조작해서 블록코딩·엔트리파이썬 작품을 만들어요.',
    long_description: [
      '엔트리 오프라인 앱을 Claude가 직접 조작해서 작품을 만들고, 실행해서 확인하고, .ent 파일로 저장합니다.',
      '',
      '- 오브젝트·배경·소리 추가, 엔트리파이썬/블록 코드 작성, 변수·신호·장면 관리',
      '- 실행, 키보드·마우스 입력, 스크린샷과 변수 값으로 동작 확인',
      '- 크롬 확장 「Entry MCP 연결」을 설치하면 온라인 엔트리(playentry.org) 작업 화면도 조작 ("온라인 엔트리에 연결해줘")',
      '',
      '**준비물:** 엔트리 오프라인 앱(https://playentry.org/download/offline). 엔트리가 기본 위치가 아닌 곳에 설치돼 있으면 설정에서 실행 파일을 골라 주세요.',
      '',
      '엔트리(커넥트재단)와 관계없는 비공식 프로젝트입니다.',
    ].join('\n'),
    author: { name: 'l2l2l4', url: 'https://github.com/l2l2l4' },
    repository: { type: 'git', url: 'https://github.com/l2l2l4/entry-offline-mcp' },
    homepage: 'https://github.com/l2l2l4/entry-offline-mcp',
    support: 'https://github.com/l2l2l4/entry-offline-mcp/issues',
    icon: 'icon.png',
    server: {
      type: 'node',
      entry_point: 'src/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/src/index.js'],
        env: {
          ENTRY_PATH: '${user_config.entry_path}',
          ENTRY_MCP_HOME: '${user_config.work_dir}',
        },
      },
    },
    tools,
    keywords: ['entry', '엔트리', 'block-coding', 'entry-python', 'education'],
    license: 'MIT',
    compatibility: {
      platforms: ['win32', 'darwin'],
      runtimes: { node: '>=22.0.0' },
    },
    user_config: {
      entry_path: {
        type: 'file',
        title: '엔트리 실행 파일 (선택)',
        description: '비워 두면 자동으로 찾습니다(Windows: C:\\Entry\\Entry.exe 등, macOS: /Applications/Entry.app). 다른 곳에 설치했을 때만 고르세요.',
        required: false,
        default: '',
      },
      work_dir: {
        type: 'directory',
        title: '작업 폴더 (선택)',
        description: '작품·이미지·스크린샷을 저장할 폴더. 비워 두면 문서\\EntryMCP 폴더를 씁니다.',
        required: false,
        default: '',
      },
    },
  };
  fs.writeFileSync(path.join(STAGE, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const mcpb = 'npx -y @anthropic-ai/mcpb';
  execSync(`${mcpb} validate "${path.join(STAGE, 'manifest.json')}"`, { stdio: 'inherit' });
  fs.rmSync(OUT, { force: true });
  execSync(`${mcpb} pack "${STAGE}" "${OUT}"`, { stdio: 'inherit' });
  console.log('built', OUT, (fs.statSync(OUT).size / 1024 / 1024).toFixed(2) + ' MB', tools.length + ' tools');
  // release asset for Claude in Chrome / claude.ai users (no MCP server): the skill zip
  const sk = require('./build-skill');
  for (const f of sk.build()) console.log('built', f);
  // the Chrome extension alone, for people who only use Claude in Chrome (unzip, then "load unpacked")
  const EXT_ZIP = path.join(DIST, 'entry-mcp-extension.zip');
  fs.writeFileSync(EXT_ZIP, sk.zip([{ name: 'entry-mcp-extension/', dir: true }, ...sk.listFiles(path.join(ROOT, 'extension'), 'entry-mcp-extension')]));
  console.log('built', EXT_ZIP);
})().catch((e) => { console.error(e); process.exit(1); });
