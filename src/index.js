#!/usr/bin/env node
// Entry (엔트리) offline MCP server – lets AI agents (Claude, Codex, ...) build Entry block / Entry-Python projects
// by driving the locally installed Entry app over the Chrome DevTools Protocol.
'use strict';
const fs = require('fs');
const path = require('path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { CdpClient, KEY_NAMES } = require('./cdp');
const { AssetLibrary } = require('./assets');
const { findEntryExe, findEntryAsar, isEntryProcessRunning, killEntry, startEntry, sleep } = require('./launcher');
const { inspectEnt, pruneTemp, tempRel } = require('./entfile');
const audio = require('./audio');
const { ExtensionHub, OnlineCdpClient, EXTENSION_DIR, EXTENSION_VERSION, EXTENSION_ID } = require('./online');

const PORT = Number(process.env.ENTRY_DEBUG_PORT || 9333);
// two ways to reach Entry: the offline app (CDP on PORT) or an online playentry.org tab (Chrome extension).
// `cdp` is whichever one is in use; entry_launch(target) switches it.
const offlineCdp = new CdpClient(PORT);
const hub = new ExtensionHub();
const onlineCdp = new OnlineCdpClient(hub);
let cdp = process.env.ENTRY_TARGET === 'online' ? onlineCdp : offlineCdp;
const isOnline = () => cdp === onlineCdp;
if (process.env.ENTRY_ONLINE !== '0') hub.start().catch(() => {});
let assets = null;
function getAssets() {
  if (assets) return assets;
  const exe = findEntryExe();
  const asarPath = findEntryAsar(exe);
  if (!asarPath) {
    throw new Error(
      '엔트리 리소스(app.asar)를 찾지 못했습니다. 환경변수 ENTRY_ASAR로 경로를 지정하세요.' +
        (isOnline() ? ' (라이브러리 검색은 온라인에서도 엔트리 오프라인 앱의 내장 목록을 씁니다. 오프라인 앱을 설치하면 온라인 작업에서도 라이브러리 그림·소리를 넣을 수 있습니다.)' : '')
    );
  }
  assets = new AssetLibrary(asarPath);
  assets.load();
  return assets;
}
const GUIDE = fs.readFileSync(path.join(__dirname, '..', 'GUIDE.md'), 'utf8');
const GUIDE_STYLE = fs.readFileSync(path.join(__dirname, '..', 'GUIDE_STYLE.md'), 'utf8');

// ------------------------------------------------------------------ working folder (auto-created on first run)
const os = require('os');
function defaultHome() {
  if (process.env.ENTRY_MCP_HOME) return process.env.ENTRY_MCP_HOME;
  const docs = path.join(os.homedir(), 'Documents');
  return path.join(fs.existsSync(docs) ? docs : os.homedir(), 'EntryMCP');
}
const HOME = defaultHome();
const DIRS = { home: HOME, projects: path.join(HOME, 'projects'), images: path.join(HOME, 'images'), sounds: path.join(HOME, 'sounds'), screenshots: path.join(HOME, 'screenshots'), json: path.join(HOME, 'json') };
// shown in launch / status: the home folder once, not six full paths
const WORKSPACE = { home: HOME, folders: Object.keys(DIRS).filter((k) => k !== 'home') };
let firstRun = false;
function ensureWorkspace() {
  if (!fs.existsSync(HOME)) firstRun = true;
  for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
  const readme = path.join(HOME, 'README.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(
      readme,
      [
        'Entry MCP 작업 폴더 (MCP가 처음 실행될 때 자동 생성됨)',
        '',
        "projects    : 저장한 엔트리 작품(.ent)",
        "images      : 오브젝트/모양으로 쓸 이미지 파일을 넣어두는 곳",
        "sounds      : 소리로 쓸 mp3/wav 파일을 넣어두는 곳",
        "screenshots : 실행 화면 캡처",
        "json        : 내보낸 project JSON",
        "",
        "도구에 상대경로를 주면 이 폴더 기준으로 처리됩니다.",
        "다른 위치를 쓰려면 환경변수 ENTRY_MCP_HOME 을 설정하세요.",
      ].join(String.fromCharCode(13, 10)),
      'utf8'
    );
  }
}
ensureWorkspace();
// Resolve a user path: absolute stays, relative goes under the given workspace sub-folder.
function wpath(p, kind = 'home') {
  if (!p) return p;
  if (path.isAbsolute(p)) return path.normalize(p);
  return path.join(DIRS[kind] || HOME, p);
}
function findInput(p, kinds) {
  if (path.isAbsolute(p)) return p;
  for (const k of kinds) {
    const c = path.join(DIRS[k], p);
    if (fs.existsSync(c)) return c;
  }
  return path.join(DIRS[kinds[0]], p);
}
function safeName(n) {
  return String(n || 'entry_project').replace(/[\\/:*?"<>|]/g, '_').trim() || 'entry_project';
}

// ------------------------------------------------------------------ helpers
// one console entry as a short line (repeats were folded when captured)
const logLine = (l) => `[${l.level}] ${String(l.text).slice(0, 300)}${l.repeat ? ` (×${l.repeat})` : ''}`;
const text = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] });
// for unexpected errors raised inside Entry's page (not our own "fail()" messages) append where it happened
const errorResult = (e) => {
  let msg = e && e.message ? e.message : String(e);
  if (e && e.bridgeStack && /Cannot read|is not a function|is not defined|undefined/.test(msg)) msg += ' @ ' + String(e.bridgeStack).split('\n').slice(1, 3).map((l) => l.trim()).join(' | ');
  return { isError: true, content: [{ type: 'text', text: '오류: ' + msg }] };
};

// ------------------------------------------------------------------ online Entry (Chrome extension)
// The extension is loaded from a fixed folder in the workspace (the npm / npx copy of this package can move).
const EXT_HOME = path.join(HOME, 'chrome-extension');
// remembered across MCP restarts: has the extension ever connected on this computer? (then it is installed,
// and a slow first connection means "asleep", not "missing")
const ONLINE_STATE = path.join(HOME, '.online-connected');
const extensionSeen = () => hub.everConnected || fs.existsSync(ONLINE_STATE);
hub.onEvent((m) => {
  if (m.type !== 'connected') return;
  try {
    fs.mkdirSync(path.dirname(ONLINE_STATE), { recursive: true });
    fs.writeFileSync(ONLINE_STATE, new Date().toISOString() + ' ' + (m.version || ''));
  } catch (e) {}
});

// open a URL in the user's default browser (the extension notices a new Entry tab at once)
function openInBrowser(url) {
  const { spawn } = require('child_process');
  try {
    if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch (e) {
    return false;
  }
}
function installExtensionFolder() {
  let updated = false;
  try {
    // compare contents, not just the version: files can change within one version while developing
    const existed = fs.existsSync(path.join(EXT_HOME, 'manifest.json'));
    fs.mkdirSync(EXT_HOME, { recursive: true });
    for (const f of fs.readdirSync(EXTENSION_DIR)) {
      const src = fs.readFileSync(path.join(EXTENSION_DIR, f));
      const dst = path.join(EXT_HOME, f);
      if (!fs.existsSync(dst) || !src.equals(fs.readFileSync(dst))) {
        fs.writeFileSync(dst, src);
        if (existed) updated = true;
      }
    }
  } catch (e) {
    return { dir: EXTENSION_DIR, error: e.message };
  }
  return { dir: EXT_HOME, updated };
}

// open the extension folder and Chrome's extensions page, so installing is: developer mode → load unpacked → pick folder
function openExtensionSetup(dir) {
  const { spawn } = require('child_process');
  const run = (cmd, args) => {
    try {
      spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      return true;
    } catch (e) {
      return false;
    }
  };
  const opened = [];
  if (process.platform === 'win32') {
    if (run('explorer.exe', [dir])) opened.push('folder');
    const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((b) => path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe')).find((p) => fs.existsSync(p));
    if (chrome && run(chrome, ['chrome://extensions'])) opened.push('chrome://extensions');
  } else if (process.platform === 'darwin') {
    if (run('open', [dir])) opened.push('folder');
    if (run('open', ['-a', 'Google Chrome', 'chrome://extensions'])) opened.push('chrome://extensions');
  }
  return opened;
}

function onlineSetupSteps(dir) {
  return [
    '크롬 주소창에 chrome://extensions 를 엽니다.',
    '오른쪽 위 "개발자 모드"를 켭니다.',
    '"압축해제된 확장 프로그램을 로드합니다"를 누르고 이 폴더를 고릅니다: ' + dir,
    '(처음 한 번만) 확장 아이콘 목록에서 "Entry MCP 연결"을 고정해 두면 연결 상태를 보기 쉽습니다.',
  ];
}

function onlineHint(e) {
  const m = String((e && e.message) || e || '');
  if (/^PAUSED:/.test(m)) return m.replace(/^PAUSED:\s*/, '');
  if (/^NO_TAB:/.test(m)) return m.replace(/^NO_TAB:\s*/, '') + " entry_launch(target='online')으로 엔트리 작업 화면을 열 수 있습니다.";
  return m;
}

async function ensureOnline() {
  if (onlineCdp.connected) return;
  if (!hub.port) await hub.start();
  if (!hub.connected && !(await hub.waitConnected(extensionSeen() ? 6000 : 1000))) {
    throw new Error(
      hub.port
        ? "Chrome 확장 프로그램 'Entry MCP 연결'이 연결돼 있지 않습니다. entry_launch(target='online')을 호출하면 설치 방법을 알려 줍니다 (이미 설치돼 있다면 크롬이 켜져 있는지, 확장 팝업에서 AI 조작 허용이 켜져 있는지 확인)."
        : '온라인 연결용 로컬 포트를 열지 못했습니다: ' + hub.startError
    );
  }
  try {
    await onlineCdp.connect();
  } catch (e) {
    throw new Error(onlineHint(e));
  }
}

async function ensureConnected() {
  if (isOnline()) return ensureOnline();
  if (cdp.connected) return;
  if (!(await cdp.isPortOpen())) {
    const running = await isEntryProcessRunning();
    throw new Error(
      running
        ? `Entry가 디버그 포트(${PORT}) 없이 실행 중입니다. entry_launch(restart=true)로 재시작하세요 (저장하지 않은 작업은 사라질 수 있으니 사용자에게 먼저 확인).`
        : 'Entry가 실행 중이 아닙니다. 먼저 entry_launch를 호출하세요.'
    );
  }
  await cdp.connect();
}

// helpers that must work even while Entry is still loading / showing a dialog
const NO_READY_WAIT = new Set(['isReady', 'findModal', 'dismissAlert', 'clickModal', 'stageRect', 'forceRender', 'captureStage']);

async function bridge(fn, ...args) {
  return bridgeT(120000, fn, ...args);
}
// time limit for opening / saving: big projects (tens of MB) need minutes
const fileTimeout = (bytes) => Math.min(600000, 120000 + Math.round((Number(bytes) || 0) / 1048576) * 2500);

async function bridgeT(timeoutMs, fn, ...args) {
  await ensureConnected();
  if (!NO_READY_WAIT.has(fn)) {
    // Entry may still be booting right after entry_launch: wait a little instead of failing with an internal error
    const t0 = Date.now();
    while (!(await cdp.call('isReady').catch(() => false))) {
      if (Date.now() - t0 > 15000) {
        const modal = await cdp.call('findModal').catch(() => null);
        throw new Error('엔트리가 아직 준비되지 않았습니다' + (modal ? ` (대화상자: ${JSON.stringify(modal).slice(0, 200)})` : '') + '. entry_status로 상태를 확인하세요.');
      }
      await sleep(500);
    }
  }
  try {
    return await cdp.callT(timeoutMs, fn, ...args);
  } catch (e) {
    // the call keeps running inside Entry after a time-out: say so, so the same work is not started twice
    if (/CDP Runtime\.evaluate timeout/.test(e.message)) throw new Error(`엔트리 작업(${fn})이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다. 엔트리 안에서는 아직 진행 중일 수 있으니 같은 작업을 바로 다시 하지 말고, 잠시 뒤 entry_status로 상태를 확인하세요.`);
    throw e;
  }
}

// wait (inside Entry, in chunks under the CDP time limit) until the conditions hold
async function waitUntilLoop(until, any, timeoutMs) {
  const total = Math.max(0, Math.min(Number(timeoutMs) || 10000, 600000));
  const t0 = Date.now();
  let r;
  do {
    const chunk = Math.min(45000, Math.max(0, total - (Date.now() - t0)));
    r = await bridgeT(chunk + 20000, 'waitUntil', until, { any: !!any, maxMs: chunk });
    if (r.met || r.stopped) break;
  } while (Date.now() - t0 < total);
  const out = { met: r.met, ms: Date.now() - t0, values: r.values };
  if (r.stopped) out.note = '작품 실행이 멈춰서 기다리기를 끝냈습니다.';
  else if (!r.met) out.note = `${total}ms 안에 조건이 맞지 않았습니다.`;
  return out;
}

// ------------------------------------------------------------------ script backups (before entry_set_script replaces code)
const SCRIPT_BACKUP = path.join(HOME, 'backup', 'scripts');
const stampNow = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').replace('.', '_').slice(0, 19);
async function backupScript(object, tag) {
  const b = await bridge('scriptBackup', object);
  if (!b.threads.length) return null;
  fs.mkdirSync(SCRIPT_BACKUP, { recursive: true });
  // project name + object id: a new project's default object has the same id in every project
  const key = backupKey(b);
  const file = path.join(SCRIPT_BACKUP, `${key}__${stampNow()}${tag ? '__' + tag : ''}.json`);
  fs.writeFileSync(file, JSON.stringify({ project: b.project, object: b.name, id: b.id, savedAt: new Date().toISOString(), blocks: b.blocks, threads: b.threads }));
  // keep the newest 20 per object
  const mine = scriptBackups(b);
  mine.slice(0, Math.max(0, mine.length - 20)).forEach((f) => {
    try {
      fs.unlinkSync(path.join(SCRIPT_BACKUP, f));
    } catch (e) {}
  });
  return file;
}
const backupProject = (b) => safeName(b.project || 'project').replace(/__/g, '_');
const backupKey = (b) => `${backupProject(b)}__${safeName(b.name).replace(/__/g, '_')}__${b.id}`;
// same project and object id (the object's name may have changed); newest last
function scriptBackups(b) {
  if (!fs.existsSync(SCRIPT_BACKUP)) return [];
  return fs
    .readdirSync(SCRIPT_BACKUP)
    .filter((f) => f.startsWith(backupProject(b) + '__') && f.includes(`__${b.id}__`) && f.endsWith('.json'))
    .sort((x, y) => x.split('__').slice(3).join('__').localeCompare(y.split('__').slice(3).join('__')));
}

// a project file the user named: relative paths are looked up in the work folder (projects, then home)
function resolveEnt(p) {
  let abs = findInput(p, ['projects', 'home']);
  if (!fs.existsSync(abs) && fs.existsSync(abs + '.ent')) abs += '.ent';
  if (!fs.existsSync(abs)) throw new Error('파일 없음: ' + abs);
  return abs;
}
// local path of a picture / sound file of the open project
function localAssetFile(u, tempRoot) {
  if (!u) return null;
  let s = String(u);
  if (/^file:/i.test(s)) s = decodeURI(s.replace(/^file:\/*/i, process.platform === 'win32' ? '' : '/'));
  if (path.isAbsolute(s) && fs.existsSync(s)) return s;
  const rel = tempRel(s);
  if (rel && tempRoot) {
    const p = path.join(path.dirname(tempRoot), rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// non-mp3 sounds of the open project → mp3, keeping each sound's id and name
async function convertSounds(object) {
  const { tempRoot, sounds } = await bridge('soundList', object || null);
  const todo = sounds.filter((s) => !audio.isMp3(s.ext ? 'x' + (String(s.ext).startsWith('.') ? s.ext : '.' + s.ext) : s.fileurl || ''));
  const converted = [];
  const failed = [];
  const byObj = new Map();
  const temps = [];
  try {
    for (const s of todo) {
      const src = localAssetFile(s.fileurl, tempRoot) || localAssetFile(s.path, tempRoot);
      if (!src) {
        failed.push({ object: s.objectName, sound: s.name, error: '원본 파일을 찾지 못함' });
        continue;
      }
      try {
        const mp3 = await audio.toTempMp3(src);
        temps.push(mp3);
        if (!byObj.has(s.object)) byObj.set(s.object, []);
        byObj.get(s.object).push({ ref: s.id, file: mp3, label: s.objectName + '/' + s.name });
      } catch (e) {
        failed.push({ object: s.objectName, sound: s.name, error: e.message });
      }
    }
    for (const [obj, items] of byObj) {
      try {
        await bridge('replaceAssets', obj, 'sound', items.map(({ ref, file }) => ({ ref, file })));
        items.forEach((it) => converted.push(it.label));
      } catch (e) {
        items.forEach((it) => failed.push({ sound: it.label, error: e.message }));
      }
    }
  } finally {
    temps.forEach(audio.cleanupTemp);
  }
  return { checked: sounds.length, converted: converted.length, list: converted.slice(0, 50), failed: failed.length ? failed : undefined, note: converted.length ? 'ID와 이름은 그대로입니다. 저장(entry_project save, prune=true 권장)하면 옛 wav 파일은 빠집니다.' : todo.length ? undefined : 'mp3가 아닌 소리가 없습니다.' };
}

function tool(server, name, description, schema, handler) {
  server.registerTool(name, { description, inputSchema: schema }, async (args) => {
    try {
      return await handler(args || {});
    } catch (e) {
      return errorResult(e);
    }
  });
}

// Batch: one call handles many items, each item being the tool's normal arguments. Every tool call re-sends the
// whole conversation, so fewer calls save far more tokens than shorter results do.
const BATCH_MAX = 50;
const issueText = (e) => (e && Array.isArray(e.issues) ? e.issues.map((i) => (i.path && i.path.length ? i.path.join('.') + ': ' : '') + i.message).join('; ') : e && e.message ? e.message : String(e));
function batchTool(server, name, description, schema, batchKey, one) {
  const single = z.object(schema);
  const loose = {};
  for (const [k, s] of Object.entries(schema)) loose[k] = s.safeParse(undefined).success ? s : s.optional();
  loose[batchKey] = z
    .array(z.record(z.string(), z.any()))
    .max(BATCH_MAX)
    .optional()
    .describe(`여러 개를 한 번에(각 항목 = 이 도구의 인자 형식, 최대 ${BATCH_MAX}개). 실패한 항목만 error로 표시하고 나머지는 계속합니다. 2개 이상이면 꼭 이것으로 한 번에 호출하세요(호출 수가 줄어 토큰 절약).`);
  tool(server, name, description, loose, async (args) => {
    const list = args[batchKey];
    if (Array.isArray(list) && list.length) {
      // not connected: one error for the whole call instead of the same error for every item
      await ensureConnected();
      const results = [];
      let failed = 0;
      for (let i = 0; i < list.length; i++) {
        try {
          results.push(await one(single.parse(list[i])));
        } catch (e) {
          failed++;
          const msg = issueText(e);
          // Entry is busy (dialog, reload) or gone: the rest would fail the same way
          if (/아직 준비되지 않았습니다|연결이 끊어졌습니다|CDP not connected/.test(msg)) {
            return text({ done: i - failed + 1, failed, results, stopped: { i, error: msg, note: `남은 ${list.length - i}개는 하지 않았습니다.` } });
          }
          // the same error again (e.g. a name that does not exist): say so instead of repeating it
          const same = results.find((r) => r.error === msg);
          results.push(same ? { i, error: `i:${same.i}과 같은 오류` } : { i, error: msg });
        }
      }
      return text({ done: list.length - failed, failed, results });
    }
    const a = Object.assign({}, args);
    delete a[batchKey];
    const p = single.safeParse(a);
    if (!p.success) throw new Error(issueText(p.error) + ` (여러 개는 ${batchKey}:[...]로)`);
    return text(await one(p.data));
  });
}

async function waitReady(timeoutMs = 40000) {
  const t0 = Date.now();
  let lastErr;
  let modalSince = 0;
  while (Date.now() - t0 < timeoutMs) {
    try {
      if (!cdp.connected) {
        if (await cdp.isPortOpen()) await cdp.connect();
        else {
          await sleep(500);
          continue;
        }
      }
      const st = await cdp.call('isReady').catch(() => false);
      if (st) return { ready: true };
      const modal = await cdp.call('findModal').catch(() => null);
      // a dialog that stays for a few seconds needs the user's decision (e.g. project recovery);
      // short-lived ones (loading popups) are just waited out
      if (modal) {
        if (!modalSince) modalSince = Date.now();
        if (Date.now() - modalSince > 3000) return { ready: false, modal };
      } else modalSince = 0;
    } catch (e) {
      lastErr = e;
      cdp.close();
      // online: waiting does not help when the user must act (dialog in the tab, AI control switched off)
      if (isOnline() && /대화상자|응답하지 않습니다|PAUSED/.test(e.message)) throw e;
    }
    await sleep(700);
  }
  throw new Error('Entry 준비 대기 시간 초과' + (lastErr ? ': ' + lastErr.message : ''));
}

async function stageScreenshot(target = 'stage') {
  let clip = null;
  if (target === 'stage') {
    // preferred: force-render + read the stage canvas (always the current frame, even if the window is hidden)
    try {
      const png = await bridge('captureStage');
      if (png) return { type: 'image', data: png, mimeType: 'image/png' };
    } catch (e) {}
    const r = await bridge('stageRect');
    if (r && r.width > 0) clip = { x: r.x, y: r.y, width: r.width, height: r.height, scale: Math.max(1, 480 / r.width) };
  }
  try {
    await bridge('forceRender');
  } catch (e) {}
  const data = await cdp.screenshot(clip);
  return { type: 'image', data, mimeType: 'image/png' };
}

function stageToClient(rect, x, y) {
  return { cx: rect.x + ((Number(x) + 240) / 480) * rect.width, cy: rect.y + ((135 - Number(y)) / 270) * rect.height };
}

const keyCodeOf = (k) => {
  if (typeof k === 'number') return k;
  const s = String(k);
  const map = { space: 32, enter: 13, left: 37, up: 38, right: 39, down: 40, shift: 16, ctrl: 17, control: 17, alt: 18, esc: 27, escape: 27, tab: 9, backspace: 8 };
  if (map[s.toLowerCase()] !== undefined) return map[s.toLowerCase()];
  if (/^[a-z]$/i.test(s)) return s.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(s)) return 48 + Number(s);
  if (/^\d+$/.test(s)) return Number(s);
  throw new Error('알 수 없는 키: ' + k);
};

// ------------------------------------------------------------------ schemas
const ObjectProps = z
  .object({
    name: z.string().optional(),
    x: z.number().optional().describe('stage x (-240 ~ 240, 0 = center)'),
    y: z.number().optional().describe('stage y (-135 ~ 135, 0 = center, up is +)'),
    size: z.number().optional().describe("Entry '크기' = (보이는 너비+높이)/2 px. 새 이미지는 엔트리가 자동으로 (너비+높이)≈200px로 줄이거나 키움"),
    scale: z.number().optional().describe('이미지 원본 픽셀 배율 (1 = 원본 크기 그대로, 예: 480x270 배경을 무대에 꽉 차게). scaleX/scaleY를 함께 설정'),
    scaleX: z.number().optional(),
    scaleY: z.number().optional(),
    rotation: z.number().optional().describe('방향(회전) in degrees'),
    direction: z.number().optional().describe('이동 방향 in degrees (90 = right, 0 = up)'),
    visible: z.boolean().optional(),
    rotateMethod: z.enum(['free', 'vertical', 'none']).optional().describe('free=360°, vertical=좌우만 뒤집기, none=회전 안함'),
    locked: z.boolean().optional(),
    picture: z.union([z.string(), z.number()]).optional().describe('현재 모양으로 할 모양 이름/ID/인덱스'),
    layer: z.union([z.enum(['front', 'back', 'forward', 'backward']), z.number()]).optional().describe('z-order within the scene; 0 = front-most'),
    text: z.string().optional().describe('textbox only'),
    fontSize: z.number().optional().describe('textbox only'),
    fontFamily: z.string().optional().describe("textbox only: 'Nanum Gothic'(기본), 'Nanum Myeongjo', 'Nanum Barun Pen', 'Nanum Pen Script', 'NanumSquareRound', 'MaruBuri', 'NotoSans', 'D2 Coding', 'yg-jalnan', 'designhouseOTFLight00', 'DungGeunMo', 'UhBeemysen'"),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    color: z.string().optional().describe('textbox text color #rrggbb'),
    bgColor: z.string().optional().describe("textbox background color #rrggbb or 'transparent'"),
    lineBreak: z.boolean().optional().describe('textbox: multi-line mode'),
    textAlign: z.enum(['left', 'center', 'right']).optional(),
    width: z.number().optional().describe('textbox width'),
    height: z.number().optional().describe('textbox height'),
  })
  .partial();

const BlockArray = z.array(z.any());

// ------------------------------------------------------------------ server
const server = new McpServer(
  { name: 'entry-offline', version: require('../package.json').version },
  {
    instructions:
      'Entry(엔트리) 오프라인 앱을 직접 조작해 블록코딩/엔트리파이썬 작품을 만드는 도구입니다. ' +
      "크롬 확장 'Entry MCP 연결'이 있으면 크롬에 열린 온라인 엔트리(playentry.org) 작업 화면도 같은 도구로 조작합니다(entry_launch target='online'). " +
      '처음에는 entry_guide를 읽고 entry_launch로 앱을 연결하세요. 새 작품을 만들 때의 흐름: entry_project(new) → entry_search_assets/entry_add_object로 오브젝트·배경 배치 → entry_data로 변수/리스트/신호 → ' +
      '(화면이 바뀌는 작품은 한 장면에 몰아넣지 말고 entry_scene add로 시작/게임/결과처럼 장면을 나누세요) → ' +
      'entry_set_script(python 또는 blocks)로 코드 작성 → entry_run + entry_screenshot/entry_runtime_state/entry_input/entry_watch로 실제 실행해 검증 → entry_project(save). ' +
      '여러 개를 만들거나 바꿀 때는 entry_data(entries)·entry_add_object(objects)·entry_update_object(updates)·entry_set_script(scripts)로 한 번에 호출하세요(호출 수가 토큰을 가장 많이 씁니다). ' +
      '이미 만든 작품을 고칠 때는 entry_project(new)로 처음부터 다시 만들지 마세요(현재 작품이 사라집니다). 열려 있는 작품을 그대로 두거나 entry_project(open)으로 연 뒤, ' +
      '바뀐 오브젝트만 entry_update_object / entry_set_script / entry_object_assets / entry_data로 고치고 entry_project(save)하세요. ' +
      '새 작품을 만들거나 움직임·연출·화면을 다듬기 전에는 entry_guide(topic="style")도 한 번 읽고 따르세요(사람이 만든 작품을 분석한 스타일 지침). ' +
      '블록 형식이 헷갈리면 entry_block_reference로 확인하세요. ' +
      "사용자가 온라인 엔트리(playentry.org)에서 작업하길 원하면 entry_launch(target='online')으로 사용자의 크롬 탭에 연결하세요(Chrome 확장 'Entry MCP 연결' 필요, 없으면 설치 안내가 나옴).",
  }
);

// ---- guide
tool(
  server,
  'entry_guide',
  "엔트리 MCP 설명서. topic='main'(기본): 좌표계, 블록 JSON 형식, 엔트리파이썬 문법, 제작 팁(약 26KB). topic='style': 사람이 만든 작품 30개를 분석한 스타일 지침 — 부드러운 움직임 예시 코드, 코드 구조, 손맛, 화면 구성, 점검표(약 13KB). 새 작품을 만들거나 연출을 다듬기 전에 읽으세요. 각각 세션당 한 번만 읽고 이후에는 기억해서 쓰세요.",
  { topic: z.enum(['main', 'style']).optional().describe("'main'(기본 설명서) 또는 'style'(사람처럼 만들기 지침)") },
  async ({ topic }) => text(topic === 'style' ? GUIDE_STYLE : GUIDE)
);

// user-invocable prompt (shown as a slash command / prompt in MCP clients that support prompts)
server.registerPrompt(
  'human_style',
  {
    title: '사람처럼 엔트리 작품 만들기',
    description: '사람이 만든 작품을 분석한 스타일 지침에 따라 엔트리 작품을 만들거나 다듬습니다.',
    argsSchema: { request: z.string().optional().describe('만들거나 다듬을 작품 설명 (예: 소리로 길을 찾는 미로 게임)') },
  },
  ({ request }) => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `아래 스타일 지침에 따라 엔트리 작품 작업을 해 주세요. 문법과 도구 사용법은 entry_guide(기본 설명서)를 따르세요.

요청: ${request || '(아직 없음 — 무엇을 만들지 먼저 물어봐 주세요)'}

---

${GUIDE_STYLE}`,
        },
      },
    ],
  })
);

// ---- launch / status
const ONLINE_NOTES = [
  "저장: entry_project(save)는 사용자 계정으로 엔트리 서버에 저장합니다(사용자가 저장을 원할 때만). .ent 파일 열기/저장(open, save의 path)은 오프라인 전용입니다.",
  '그림·소리: 엔트리 라이브러리(entry_search_assets → entry_add_object library / entry_object_assets library_ids)를 쓸 수 있고, 내 컴퓨터 그림(png·jpg·bmp·svg, 5MB 이하)은 image_paths / files로 주면 엔트리 서버에 올려서 넣습니다. 소리 파일(add_sound / replace_sound의 files)은 mp3로 바꿔서 올립니다(10MB 이하). 엔트리 서버의 검사에서 거부된 파일(rejected)은 다시 올리지 마세요. 작품에 이미 있는 소리의 mp3 변환(convert_sounds)은 아직 안 됩니다.',
  '엔트리 탭이 다른 탭에 가려지거나 창이 최소화되면 크롬이 실행을 멈추거나 느리게 합니다. 실행·입력 테스트 중에는 엔트리 탭을 앞에 띄워 두라고 사용자에게 알려 주세요.',
  '작품 공유·게시·댓글 같은 계정 활동은 하지 마세요.',
];

const NO_UPLOAD_ONLINE =
  '온라인 엔트리에서는 작품에 이미 들어 있는 소리를 mp3로 바꾸는 convert_sounds를 아직 지원하지 않습니다. 새 소리 파일은 add_sound / replace_sound의 files로 주면 mp3로 바꿔서 올립니다.';

// online: local picture files go to the page as base64 and the page uploads them to playentry.org
const UPLOAD_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.bmp': 'image/bmp', '.svg': 'image/svg+xml' };
function uploadImages(absPaths) {
  return absPaths.map((f) => {
    const type = UPLOAD_TYPES[path.extname(f).toLowerCase()];
    if (!type) throw new Error(`온라인 엔트리에는 png·jpg·bmp·svg 그림만 올릴 수 있습니다: ${f}`);
    const size = fs.statSync(f).size;
    if (size > 5 * 1024 * 1024) throw new Error(`5MB가 넘는 그림은 온라인 엔트리에 올릴 수 없습니다: ${f} (${(size / 1048576).toFixed(1)}MB)`);
    return { name: path.basename(f, path.extname(f)), type, base64: fs.readFileSync(f).toString('base64') };
  });
}
// sounds: mp3 only (callers convert other formats with audio.toTempMp3 first), 10MB at most
function uploadSounds(absPaths) {
  return absPaths.map((f) => {
    if (!audio.isMp3(f)) throw new Error(`온라인 엔트리에는 mp3 소리만 올릴 수 있습니다: ${f}`);
    const size = fs.statSync(f).size;
    if (size > 10 * 1024 * 1024) throw new Error(`10MB가 넘는 소리는 온라인 엔트리에 올릴 수 없습니다: ${f} (${(size / 1048576).toFixed(1)}MB)`);
    return { name: path.basename(f, path.extname(f)), type: 'audio/mpeg', base64: fs.readFileSync(f).toString('base64') };
  });
}

// hidden tab / minimized window: the browser slows or stops Entry's engine timer and drawing.
// Offline too (Entry launched by entry_launch runs with background throttling off, but drawing still stops).
async function onlineVisibility() {
  try {
    const v = await cdp.evaluate('document.visibilityState');
    if (v === 'visible') return null;
    let fps = null;
    try {
      fps = await cdp.call('measureFps', 600);
    } catch (e) {}
    // hidden but running at full speed (Entry started by entry_launch with background throttling off): nothing to warn about
    if (typeof fps === 'number' && fps >= 50) return null;
    const speed = typeof fps === 'number' ? ` 지금 엔진이 초당 약 ${fps}프레임으로 돕니다(보통 60).` : '';
    return isOnline()
      ? `엔트리 탭이 화면에 보이지 않는 상태(${v})라 크롬이 실행을 멈추거나 느리게 할 수 있습니다.${speed} 엔트리 탭을 앞에 띄워 두라고 사용자에게 알려 주세요.`
      : `엔트리 창이 최소화되거나 가려진 상태(${v})라 실행이 느려지거나 화면 그리기가 멈출 수 있습니다.${speed} 창을 앞에 띄워 두거나, 정확히 확인하려면 entry_run(step)으로 프레임을 직접 넘기세요.`;
  } catch (e) {
    return null;
  }
}

async function launchOnline(url, openSetup, recovery = 'ask') {
  if (url && !/^https:\/\/playentry\.org\/ws(\/|\?|#|$)/.test(url)) throw new Error('url은 엔트리 작업 화면 주소(https://playentry.org/ws/...)여야 합니다.');
  cdp = onlineCdp;
  const notes = [];
  const ext = installExtensionFolder();
  if (!hub.port) await hub.start();
  if (!hub.port) throw new Error('온라인 연결용 로컬 포트를 열지 못했습니다: ' + hub.startError);
  // the extension looks for this server every few seconds while an Entry tab is open, when one loads, and
  // otherwise every 30 s: if it does not show up, opening the Entry page wakes it at once
  if (!hub.connected) await hub.waitConnected(extensionSeen() ? 8000 : 4000);
  let openedPage = false;
  if (!hub.connected && openSetup) {
    openedPage = openInBrowser(url || 'https://playentry.org/ws/new');
    if (openedPage) notes.push('기본 브라우저로 엔트리 작업 화면을 열었습니다.');
    await hub.waitConnected(extensionSeen() ? 20000 : 12000);
  }
  if (!hub.connected) {
    if (extensionSeen()) {
      return text({
        mode: 'online',
        connected: false,
        notes,
        message: "이 컴퓨터에서 'Entry MCP 연결' 확장이 연결된 적이 있지만 지금은 응답이 없습니다. 크롬이 켜져 있는지, 확장이 켜져 있는지(chrome://extensions) 확인하고 엔트리 작업 화면(https://playentry.org/ws/new)을 크롬에서 열어 달라고 사용자에게 요청한 뒤 다시 entry_launch(target='online')을 호출하세요.",
      });
    }
    const opened = openSetup ? openExtensionSetup(ext.dir) : [];
    return text({
      mode: 'online',
      connected: false,
      message:
        "크롬 확장 프로그램 'Entry MCP 연결'이 아직 연결되지 않았습니다. 처음이면 아래 순서로 한 번만 설치하면 됩니다(사용자에게 그대로 안내하세요). " +
        "이미 설치했다면 크롬이 켜져 있는지 확인하고, 엔트리 탭을 새로고침하거나 30초쯤 뒤에 다시 entry_launch(target='online')을 호출하세요.",
      steps: onlineSetupSteps(ext.dir),
      notes: notes.length ? notes : undefined,
      extensionFolder: ext.dir,
      opened: opened.length ? opened : undefined,
    });
  }
  const st = await onlineCdp.status();
  if (st.version !== EXTENSION_VERSION) {
    notes.push(`확장 프로그램 버전(${st.version})이 MCP 서버(${EXTENSION_VERSION})와 다릅니다. chrome://extensions에서 'Entry MCP 연결'의 새로고침(↻) 버튼을 눌러 달라고 사용자에게 알려 주세요${ext.updated ? ' (확장 폴더는 새 버전으로 바꿔 두었습니다)' : ''}.`);
  } else if (ext.updated) {
    notes.push("확장 폴더의 파일을 새것으로 바꿔 두었습니다. chrome://extensions에서 'Entry MCP 연결'의 새로고침(↻) 버튼을 눌러 달라고 사용자에게 알려 주세요.");
  }
  if (!st.enabled) {
    return text({ mode: 'online', connected: true, ready: false, message: '확장 프로그램에서 AI 조작이 꺼져 있습니다. 크롬 오른쪽 위 Entry MCP 아이콘을 눌러 "AI가 엔트리 탭을 조작하도록 허용"을 켜 달라고 사용자에게 요청하세요.', notes });
  }
  if (!st.tabs.length || (url && !openedPage)) {
    await hub.request({ type: 'open', url: url || undefined }, 40000);
    notes.push(url ? '작품 화면을 열었습니다: ' + url : '엔트리 새 작품 화면을 열었습니다 (https://playentry.org/ws/new).');
    onlineCdp.close();
  }
  let ready;
  try {
    ready = await waitReady(60000);
  } catch (e) {
    throw new Error(onlineHint(e));
  }
  // online "작품 복구" (예 / 아니요): the browser kept unsaved work of an earlier visit
  if (!ready.ready && ready.modal && /복구/.test(ready.modal.text || '') && recovery !== 'ask') {
    await cdp.call('clickModal', recovery === 'restore' ? '예' : '아니요');
    notes.push('작품 복구 대화상자: ' + (recovery === 'restore' ? '예(복구)' : '아니요'));
    await sleep(1500);
    ready = await waitReady(60000);
  }
  if (!ready.ready) {
    const rec = ready.modal && /복구/.test(ready.modal.text || '');
    return text({ mode: 'online', connected: true, ready: false, modal: ready.modal, notes, message: rec ? "엔트리가 저장하지 않은 작품을 복구할지 묻고 있습니다. 사용자에게 물어본 뒤 recovery='restore'(예) 또는 'discard'(아니요)로 다시 호출하세요." : '엔트리 화면에 대화상자가 열려 있습니다. 사용자에게 확인해 달라고 하세요.' });
  }
  const summary = await cdp.call('summary', { brief: true });
  const vis = await onlineVisibility();
  if (vis) notes.push(vis);
  const tab = onlineCdp.tab || {};
  return text({ mode: 'online', connected: true, ready: true, tab: { title: tab.title, url: tab.url }, notes: notes.length ? notes : undefined, online: ONLINE_NOTES, project: summary });
}

tool(
  server,
  'entry_launch',
  [
    'Entry에 연결합니다. 이후 모든 entry_* 도구는 연결한 쪽(오프라인 앱 또는 온라인 탭)을 조작합니다.',
    "target='offline'(기본): Entry 오프라인 앱을 원격 디버깅 포트로 실행하고 연결합니다. 이미 연결 가능하면 그대로 연결합니다. Entry가 디버그 포트 없이 실행 중이면 restart=true가 필요합니다(앱 강제 종료 → 저장 안 된 작업 손실 가능, 사용자 확인 후 사용). restart=true는 이미 연결돼 있어도 앱을 껐다 켭니다. 시작 시 \"작품 복구\" 대화상자가 뜨면 recovery 옵션으로 처리합니다.",
    "target='online': 사용자의 크롬에 열린 온라인 엔트리(playentry.org/ws/...) 탭을 'Entry MCP 연결' 확장 프로그램으로 조작합니다(사용자가 로그인한 계정 그대로). 확장이 없으면 설치 안내(폴더와 chrome://extensions를 열어 줌)를 돌려주니 사용자에게 그대로 전해 주세요. 엔트리 탭이 없으면 새 작품 화면을 열고, url을 주면 그 작품 화면을 엽니다.",
  ].join('\n'),
  {
    target: z.enum(['offline', 'online']).optional().describe("offline(기본) = 엔트리 오프라인 앱, online = 크롬의 온라인 엔트리 탭"),
    url: z.string().optional().describe("online: 열 작품 화면 주소 (https://playentry.org/ws/...). 생략하면 열려 있는 엔트리 탭을 쓰고, 없으면 새 작품 화면을 엽니다"),
    open_setup: z.boolean().optional().describe('online: 확장이 없을 때 설치 폴더와 chrome://extensions를 열어 줄지 (기본 true)'),
    restart: z.boolean().optional().describe('실행 중인 Entry를 강제 종료 후 디버그 모드로 재실행 (연결돼 있어도 재시작)'),
    recovery: z.enum(['ask', 'restore', 'discard']).optional().describe("시작 시 '작품 복구' 대화상자 처리: ask(그대로 두고 보고), restore(복구: 오프라인 확인 / 온라인 예), discard(오프라인 취소 / 온라인 아니요). 기본 ask"),
    open_file: z.string().optional().describe('엔트리가 준비되면 열 .ent 파일 경로 (상대경로는 작업폴더/projects 기준)'),
  },
  async ({ target, url, open_setup, restart, recovery = 'ask', open_file }) => {
    // without target, stay with the side already in use (offline-only options mean offline)
    if (target === 'online' || (!target && isOnline() && !restart && !open_file)) return launchOnline(url, open_setup !== false, recovery);
    cdp = offlineCdp;
    const notes = [];
    const openPath = open_file ? resolveEnt(open_file) : null;
    if (!(await cdp.isPortOpen()) || restart) {
      const running = await isEntryProcessRunning();
      if (running && !restart) {
        return errorResult(new Error(`Entry가 이미 디버그 포트 없이 실행 중입니다. 사용자에게 저장 여부를 확인한 뒤 restart=true로 다시 호출하세요.`));
      }
      if (running) {
        cdp.close();
        await killEntry();
        for (let i = 0; i < 40 && ((await isEntryProcessRunning()) || (await cdp.isPortOpen())); i++) await sleep(250);
        await sleep(800);
        notes.push('기존 Entry 프로세스를 종료했습니다.');
      }
      const exe = findEntryExe();
      if (!exe) throw new Error('엔트리 오프라인 실행 파일을 찾지 못했습니다. 환경변수 ENTRY_PATH로 경로를 지정하세요 (Windows: C:\\entry\\Entry.exe, macOS: /Applications/Entry.app).');
      startEntry(exe, PORT);
      notes.push(`Entry 실행: ${exe} (port ${PORT})`);
    }
    let st = await waitReady();
    // first run on a fresh install: Entry asks which "환경" to use. The MCP needs the full-featured one (기본형).
    for (let i = 0; i < 3 && !st.ready && st.modal && /환경을 선택/.test(st.modal.text || ''); i++) {
      const done = await cdp.call('chooseEnvironment', '기본형');
      notes.push(`첫 실행 환경 선택 대화상자: 기본형으로 진행${done ? '' : ' (버튼을 찾지 못함)'} — 사용자에게 알려 주세요`);
      await sleep(3000);
      st = await waitReady();
    }
    if (!st.ready && st.modal) {
      if (recovery === 'ask') {
        return text({ connected: true, ready: false, modal: st.modal, message: "대화상자가 열려 있습니다. 사용자에게 물어본 뒤 recovery='restore' 또는 'discard'로 다시 호출하세요.", notes });
      }
      await cdp.call('clickModal', recovery === 'restore' ? '확인' : '취소');
      notes.push(`대화상자 처리: ${recovery}`);
      await sleep(1500);
      st = await waitReady();
    }
    if (!st.ready) {
      // still blocked (e.g. by a dialog): report it instead of reading the project of a half-loaded app
      const modal = st.modal || (await cdp.call('findModal').catch(() => null));
      return text({ connected: true, ready: false, modal, notes, message: '엔트리가 아직 준비되지 않았습니다.' + (modal ? ' 화면에 대화상자가 열려 있습니다.' : ' 잠시 후 entry_status로 다시 확인하세요.'), workspace: Object.assign({ createdNow: firstRun }, WORKSPACE) });
    }
    // open the file only now that Entry is ready (opening earlier hits a half-loaded app)
    if (openPath) {
      await bridgeT(fileTimeout(fs.statSync(openPath).size), 'openEnt', openPath);
      notes.push('파일 열기: ' + openPath);
    }
    const summary = await cdp.call('summary', { brief: true });
    return text({ connected: true, ready: st.ready, notes, workspace: Object.assign({ createdNow: firstRun }, WORKSPACE), project: summary });
  }
);

const INCLUDE = z.array(z.enum(['variables', 'lists', 'messages', 'functions', 'watermark', 'all'])).optional().describe('요약에 더 넣을 것: variables(값 포함), lists(앞 10개), messages, functions, watermark, all');
tool(
  server,
  'entry_status',
  '연결 상태, 작업 폴더 경로, 현재 작품 요약(장면별 오브젝트 이름, 개수, 코딩 모드, 실행 상태)을 봅니다. 변수·리스트·신호·함수 목록은 include로 요청하고, scene으로 한 장면만 볼 수 있습니다.',
  { include: INCLUDE, scene: z.string().optional().describe('이 장면만 (이름 또는 id)') },
  async ({ include, scene }) => {
    const port = await cdp.isPortOpen();
    if (!port) {
      if (isOnline()) {
        return text({ mode: 'online', connected: false, extensionConnected: hub.connected, workspace: WORKSPACE, hint: hub.connected ? "엔트리 작업 화면 탭이 없거나 확장에서 AI 조작이 꺼져 있습니다. entry_launch(target='online')을 호출하세요." : "Chrome 확장 'Entry MCP 연결'이 연결돼 있지 않습니다. entry_launch(target='online')을 호출하세요." });
      }
      return text({ mode: 'offline', connected: false, entryRunning: await isEntryProcessRunning(), onlineExtensionConnected: hub.connected || undefined, workspace: WORKSPACE, hint: 'entry_launch를 호출하세요.' + (hub.connected ? " (온라인 엔트리 확장이 연결돼 있으니 온라인으로 작업하려면 entry_launch(target='online'))" : '') });
    }
    await ensureConnected();
    const ready = await cdp.call('isReady');
    const modal = await cdp.call('findModal');
    const summary = ready ? await cdp.call('summary', { brief: true, include, scene }) : null;
    const out = { mode: isOnline() ? 'online' : 'offline', connected: true, ready, modal, workspace: WORKSPACE, project: summary };
    if (isOnline()) {
      const tab = onlineCdp.tab || {};
      out.tab = { title: tab.title, url: tab.url };
      const vis = await onlineVisibility();
      if (vis) out.warning = vis;
    }
    return text(out);
  }
);

// ---- project
tool(
  server,
  'entry_project',
  [
    '작품 단위 작업.',
    "action='new': 새 작품(기본 엔트리봇 포함, empty=true면 오브젝트 모두 제거). 현재 작품은 저장하지 않으면 사라짐. 이미 만든 작품을 고치는 중이면 new를 쓰지 말고 open + 오브젝트 단위 수정(entry_update_object / entry_set_script / entry_object_assets)을 쓰세요.",
    "action='open': .ent 파일 열기(path; 상대경로는 작업폴더/projects 기준).",
    "action='save': .ent 파일로 저장. path 생략 시 작업폴더/projects/<작품이름>.ent. 상대경로는 작업폴더/projects 기준. name을 주면 작품 이름도 변경. 저장 뒤 파일을 다시 읽어 검사한 결과(verify: 빠진 파일, 끊긴 블록 참조, 개수 비교, 안 쓰는 파일)와 웹 업로드 경고(wav 소리 등)를 돌려줍니다. 첫 장면을 선택한 상태로 저장합니다(first_scene=false로 끔). prune=true면 작품이 안 쓰는 옛 그림·소리 파일을 작업폴더/backup으로 옮긴 뒤 저장해 파일을 줄입니다. 열었을 때와 값이 다른 변수가 있으면 valuesChanged로 알려 주고, restore_values=true면 그 값으로 되돌린 뒤 저장합니다.",
    "action='rename': 작품 이름 변경(name).",
    "action='export_json': 엔트리 원본 project JSON 전체를 반환(고급 편집용, path를 주면 파일로 저장).",
    "action='import_json': project JSON(json 문자열 또는 json_path 파일)을 그대로 불러오기.",
    "온라인 엔트리(entry_launch target='online')에서는: save가 사용자 계정으로 엔트리 서버에 저장합니다(사용자가 저장을 원할 때만, name을 주면 작품 이름도 변경). open은 지원하지 않습니다.",
  ].join('\n'),
  {
    action: z.enum(['new', 'open', 'save', 'rename', 'export_json', 'import_json']),
    path: z.string().optional(),
    name: z.string().optional(),
    empty: z.boolean().optional(),
    json: z.string().optional(),
    json_path: z.string().optional(),
    prune: z.boolean().optional().describe('save: 안 쓰는 파일을 백업 폴더로 옮긴 뒤 저장'),
    first_scene: z.boolean().optional().describe('save: 첫 장면을 선택한 상태로 저장 (기본 true)'),
    scene: z.string().optional().describe('save: 이 장면(이름)을 선택한 상태로 저장. 온라인은 이 장면 무대가 작품 썸네일 (기본은 첫 장면)'),
    restore_values: z.boolean().optional().describe('save: 테스트로 바뀐 변수/리스트 값을 연 때의 값으로 되돌린 뒤 저장'),
  },
  async ({ action, path: p, name, empty, json, json_path, prune, first_scene, scene, restore_values }) => {
    if (action === 'new' && isOnline()) {
      // a fresh /ws/new tab: the work in the current tab (maybe an already saved online project) stays untouched
      await ensureConnected();
      await hub.request({ type: 'open' }, 40000);
      onlineCdp.close();
      const st = await waitReady(60000);
      if (!st.ready && st.modal && /복구/.test(st.modal.text || '')) {
        return text({
          ready: false,
          modal: st.modal,
          message: "새 탭에서 엔트리가 저장하지 않은 작품을 복구할지 묻고 있습니다. 사용자에게 물어본 뒤 entry_launch(target='online', recovery='restore'(예) 또는 'discard'(아니요))로 답하세요. 그 뒤 새 탭에서 바로 작업하면 됩니다(이름은 entry_project rename).",
        });
      }
      if (!st.ready) throw new Error('새 엔트리 탭이 준비되지 않았습니다' + (st.modal ? ': ' + JSON.stringify(st.modal).slice(0, 200) : ''));
      const res = await bridge('newProject', name, !!empty);
      return text(Object.assign({ note: '새 탭에 새 작품을 열었습니다. 이전 탭의 작품은 그대로 남아 있습니다.' }, res));
    }
    if (action === 'new') {
      // how much work is about to be thrown away? (objects that already have code)
      let hadCode = 0;
      try {
        await ensureConnected();
        hadCode = Number(await cdp.evaluate('Entry.container.getAllObjects().filter(function (o) { return o.script && o.script.getBlockList().length > 0; }).length')) || 0;
      } catch (e) {}
      const res = await bridge('newProject', name, !!empty);
      if (hadCode > 0) {
        return text(Object.assign({}, res, {
          warning: `방금까지 열려 있던 작품(코드가 있는 오브젝트 ${hadCode}개)을 닫고 새 작품을 만들었습니다. 저장하지 않았다면 사라집니다. 이미 만든 작품을 고치는 중이었다면 new 대신 entry_project open으로 다시 열고, 바뀐 오브젝트만 entry_update_object / entry_set_script / entry_object_assets로 고치세요.`,
        }));
      }
      return text(res);
    }
    if (action === 'open' && isOnline()) {
      throw new Error("온라인 엔트리에서는 .ent 파일 열기를 지원하지 않습니다. 사용자의 다른 온라인 작품은 entry_launch(target='online', url='https://playentry.org/ws/<작품id>')로 열 수 있고, .ent 파일은 엔트리 화면의 '오프라인 작품 불러오기' 메뉴로 사용자가 직접 불러와야 합니다.");
    }
    if (action === 'save' && isOnline()) {
      if (p) throw new Error('온라인 엔트리는 파일(path)이 아니라 엔트리 서버에 저장합니다. path 없이 호출하세요.');
      const r = await bridgeT(90000, 'onlineSave', name || undefined, scene || undefined);
      r.aiNotice = {
        tellUser: '공유할 때는 작품 설명 맨 위처럼 잘 보이는 곳에 AI를 활용했다고 밝혀 달라고 사용자에게 알려 주세요(세션당 한 번이면 충분합니다).',
        example: '이 작품은 생성형 AI를 활용해 만들었습니다. (Entry MCP 사용)',
      };
      return text(r);
    }
    if (action === 'open') {
      if (!p) throw new Error('path가 필요합니다. (상대경로면 ' + DIRS.projects + ' 기준)');
      const abs = resolveEnt(p);
      return text(await bridgeT(fileTimeout(fs.statSync(abs).size), 'openEnt', abs));
    }
    if (action === 'save') {
      let abs = p ? wpath(p, 'projects') : null;
      if (!abs) {
        const cur = await bridge('setProjectName', name || undefined);
        abs = path.join(DIRS.projects, safeName(name || cur));
      }
      if (!abs.toLowerCase().endsWith('.ent')) abs += '.ent';
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const pre = await bridge('projectFiles');
      let pruned;
      if (prune) {
        if (pre.tempRoot && fs.existsSync(pre.tempRoot)) {
          const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
          pruned = pruneTemp(pre.tempRoot, pre.keep, path.join(HOME, 'backup', safeName(path.basename(abs, '.ent')) + '_' + stamp, 'temp'));
        } else pruned = { moved: 0, note: '작품에 사용자 그림·소리 파일이 없어 정리할 임시 폴더를 찾지 못했습니다.' };
      }
      const refs = await bridge('checkRefs').catch(() => null);
      const oldSize = fs.existsSync(abs) ? fs.statSync(abs).size : 0;
      const r = await bridgeT(fileTimeout(oldSize + 50 * 1048576), 'saveEnt', abs, name, { firstScene: first_scene !== false, scene: scene || undefined, restoreValues: !!restore_values });
      const stat = fs.existsSync(abs) ? fs.statSync(abs) : null;
      const out = Object.assign({}, r, { bytes: stat ? stat.size : 0, mb: stat ? Math.round((stat.size / 1048576) * 10) / 10 : 0, modified: stat ? stat.mtime.toISOString() : null });
      if (pruned) out.pruned = pruned;
      // read the written file back: is everything the project uses really in it?
      try {
        const info = inspectEnt(abs);
        const c = r.counts || pre.counts;
        const mismatch = {};
        ['scenes', 'objects', 'pictures', 'sounds', 'messages', 'functions'].forEach((k) => {
          if (c[k] !== undefined && info[k] !== c[k]) mismatch[k] = { editor: c[k], file: info[k] };
        });
        const listsMissing = (c.lists || []).filter((n) => !info.listNames.includes(n));
        const verify = { ok: !info.missingFiles.length && !Object.keys(mismatch).length && !listsMissing.length && !(refs && refs.totalProblems), pictures: info.pictures, sounds: info.sounds, lists: info.listNames.length };
        if (info.missingFiles.length) verify.missingFiles = info.missingFiles.slice(0, 20);
        if (Object.keys(mismatch).length) verify.countMismatch = mismatch;
        if (listsMissing.length) verify.listsMissing = listsMissing;
        if (refs && refs.totalProblems) verify.brokenRefs = { total: refs.totalProblems, first: refs.problems.slice(0, 10), hint: 'entry_object_assets check_refs로 전체 목록을 볼 수 있습니다.' };
        if (info.unusedFiles) verify.unusedFiles = { count: info.unusedFiles, mb: info.unusedMb, hint: prune ? undefined : '작품이 쓰지 않는 옛 파일도 함께 저장됐습니다. prune=true로 저장하면 백업 폴더로 옮긴 뒤 저장해 크기가 줄어듭니다.' };
        out.verify = verify;
        const web = [];
        if (info.nonMp3Sounds.length) web.push(`mp3가 아닌 소리 ${info.nonMp3Sounds.length}개(${info.nonMp3Sounds.slice(0, 5).map((s) => s.object + '/' + s.sound + s.ext).join(', ')}${info.nonMp3Sounds.length > 5 ? ' …' : ''})는 엔트리 웹에 올리면 소리가 나지 않을 수 있습니다. entry_object_assets convert_sounds로 mp3로 바꾸세요.`);
        if (info.bigSounds.length) web.push(`5MB가 넘는 소리 ${info.bigSounds.length}개: ${info.bigSounds.slice(0, 5).map((s) => `${s.object}/${s.sound}(${s.mb}MB)`).join(', ')}`);
        if (web.length) out.webWarnings = web;
      } catch (e) {
        out.verify = { ok: false, error: '저장한 파일을 다시 읽지 못했습니다: ' + e.message };
      }
      out.aiNotice = {
        tellUser: '공유할 때는 작품 설명 맨 위처럼 잘 보이는 곳에 AI를 활용했다고 밝혀 달라고 사용자에게 알려 주세요(세션당 한 번이면 충분합니다).',
        example: '이 작품은 생성형 AI를 활용해 만들었습니다. (Entry MCP 사용)',
      };
      return text(out);
    }
    if (action === 'rename') return text({ name: await bridge('setProjectName', name) });
    if (action === 'export_json') {
      await ensureConnected();
      const j = await cdp.evaluate('JSON.stringify(Entry.exportProject())');
      if (p) {
        const out = wpath(p, 'json');
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, j);
        return text({ saved: out, bytes: j.length });
      }
      return text(j);
    }
    if (action === 'import_json') {
      const src = json || (json_path ? fs.readFileSync(findInput(json_path, ['json', 'home']), 'utf8') : null);
      if (!src) throw new Error('json 또는 json_path가 필요합니다.');
      return text(await bridgeT(fileTimeout(src.length), 'loadProjectJson', JSON.parse(src)));
    }
  }
);

tool(
  server,
  'entry_get_project',
  "현재 작품의 상세 구조: 장면별 오브젝트(id, 이름, 좌표, 크기, 방향, 모양/소리 목록, 레이어), 변수/리스트/신호/함수. scripts='blocks'면 각 오브젝트 코드를 compact 블록 JSON으로, 'python'이면 엔트리파이썬으로 포함.",
  { scripts: z.enum(['none', 'blocks', 'python']).optional(), object: z.string().optional().describe('이 오브젝트만 자세히 (이름 또는 id)') },
  async ({ scripts = 'none', object }) => {
    if (object) {
      await ensureConnected();
      const r = await bridge('summary', { scripts });
      const all = r.scenes.flatMap((s) => s.objects);
      const o = all.find((x) => x.name === object || x.id === object);
      if (!o) throw new Error('오브젝트를 찾을 수 없음: ' + object);
      return text(o);
    }
    return text(await bridge('summary', { scripts }));
  }
);

// ---- assets
tool(
  server,
  'entry_search_assets',
  "엔트리 기본 리소스 라이브러리 검색(오프라인 내장). kind='sprite'(오브젝트: 모양 여러 개+소리 포함), 'background'(배경 오브젝트), 'picture'(모양 단일 그림), 'sound'(소리). query는 한국어/영어 키워드(공백=AND). query 없이 list_categories=true면 카테고리 목록.",
  {
    kind: z.enum(['sprite', 'background', 'picture', 'sound']),
    query: z.string().optional(),
    category: z.string().optional().describe("예: 'people', 'animal', 'background/background_nature', '배경/실내'"),
    limit: z.number().int().optional(),
    offset: z.number().int().optional(),
    list_categories: z.boolean().optional(),
  },
  async ({ kind, query, category, limit = 25, offset = 0, list_categories }) => {
    const a = getAssets();
    if (list_categories) return text(a.categories(kind === 'background' ? 'sprite' : kind));
    return text(a.search(kind, query, category, limit, offset));
  }
);

tool(
  server,
  'entry_preview_assets',
  '라이브러리 리소스의 썸네일 이미지를 봅니다(디자인 선택용). 최대 8개.',
  { kind: z.enum(['sprite', 'picture']), ids: z.array(z.string()).max(8) },
  async ({ kind, ids }) => {
    const a = getAssets();
    const content = [];
    for (const id of ids) {
      const th = a.thumbnail(kind === 'picture' ? 'picture' : 'sprite', id);
      if (!th || !th.length) {
        content.push({ type: 'text', text: `${id}: 썸네일 없음` });
        continue;
      }
      content.push({ type: 'text', text: `${id}: ${th[0].name}` });
      if (th[0].mime === 'image/png') content.push({ type: 'image', data: th[0].data, mimeType: 'image/png' });
    }
    return { content };
  }
);

// ---- objects
batchTool(
  server,
  'entry_add_object',
  [
    '오브젝트 추가.',
    "source='library': 라이브러리 스프라이트/배경(asset_id 또는 asset_name; entry_search_assets로 찾기). 배경은 자동으로 맨 뒤+잠금.",
    "source='image': 로컬 이미지 파일(image_paths, png/jpg/svg 등; 여러 장이면 모양 여러 개; 상대경로는 작업폴더/images 기준). 온라인 엔트리에서는 엔트리 서버에 올려서 넣습니다(png·jpg·bmp·svg, 5MB 이하).",
    "source='textbox': 글상자(text, props로 fontSize/color/bgColor 등).",
    "source='empty': 빈 오브젝트(붓 그리기용 등).",
    'props로 위치/크기/이름 등을 바로 지정. scene을 주면 그 장면에 추가(없으면 현재 장면).',
  ].join('\n'),
  {
    source: z.enum(['library', 'image', 'textbox', 'empty']),
    asset_id: z.string().optional(),
    asset_name: z.string().optional(),
    image_paths: z.array(z.string()).optional(),
    name: z.string().optional(),
    text: z.string().optional(),
    scene: z.string().optional(),
    // same shape as entry_update_object's props; not repeated here (the tool list is resent every turn)
    props: z.record(z.string(), z.any()).optional().describe('entry_update_object의 props와 같은 형식 (x, y, size, rotation, direction, visible, layer, 글상자 text·fontSize·color 등)'),
  },
  'objects',
  async ({ source, asset_id, asset_name, image_paths, name, text: tx, scene, props = {} }) => {
    const p = Object.assign({}, props);
    if (name) p.name = name;
    if (source === 'library') {
      const a = getAssets();
      const ref = asset_id || asset_name;
      if (!ref) throw new Error('asset_id 또는 asset_name이 필요합니다.');
      const sp = a.get('sprite', ref);
      if (!sp) throw new Error('라이브러리에서 찾을 수 없음: ' + ref + ' (entry_search_assets로 id 확인)');
      return await bridge('addLibrarySprite', sp, p, scene);
    }
    if (source === 'image') {
      if (!image_paths || !image_paths.length) throw new Error('image_paths가 필요합니다.');
      const abs = image_paths.map((x) => findInput(x, ['images', 'home']));
      abs.forEach((x) => {
        if (!fs.existsSync(x)) throw new Error('파일 없음: ' + x);
      });
      if (isOnline()) return await bridge('addPictureObject', uploadImages(abs), name, p, scene);
      return await bridge('addImageObject', abs, name, p, scene);
    }
    if (source === 'textbox') {
      const t = Object.assign({ text: tx !== undefined ? tx : props.text, name }, props);
      delete p.text;
      return await bridge('addTextBox', t, p, scene);
    }
    return await bridge('addEmptyObject', name, p, scene);
  }
);

batchTool(
  server,
  'entry_update_object',
  '오브젝트 속성 변경(이름, x/y, 크기, 방향, 이동방향, 회전방식, 보이기, 현재 모양, 레이어 순서, 글상자 글자/글꼴/색 등). 실행 전 "초기 상태"를 정하는 용도입니다.',
  { object: z.string().describe('오브젝트 이름 또는 id'), props: ObjectProps },
  'updates',
  ({ object, props }) => bridge('updateObject', object, props)
);

tool(
  server,
  'entry_object_op',
  "오브젝트 관리: action='delete' 삭제, 'duplicate' 복제(스크립트 포함, new_name), 'select' 선택(편집 화면에 표시).",
  { action: z.enum(['delete', 'duplicate', 'select']), object: z.string(), new_name: z.string().optional() },
  async ({ action, object, new_name }) => {
    if (action === 'delete') return text(await bridge('removeObject', object));
    if (action === 'duplicate') return text(await bridge('cloneObject', object, new_name));
    return text(await bridge('selectObject', object));
  }
);

tool(
  server,
  'entry_object_assets',
  [
    '오브젝트의 모양(picture)/소리(sound) 관리. 다른 장면의 오브젝트도 그 장면으로 잠시 옮겨 가서 처리합니다.',
    "add_picture: library_ids(entry_search_assets kind=picture의 id) 또는 files(로컬 이미지 경로; 상대경로는 작업폴더/images 기준).",
    "add_sound: library_ids(kind=sound의 id) 또는 files(소리 파일 경로; 상대경로는 작업폴더/sounds 기준). mp3가 아닌 파일(wav 등)은 엔트리 웹에서 소리가 안 날 수 있어 mp3로 바꿔 넣습니다(keep_original=true면 그대로).",
    'remove_picture / remove_sound / rename_picture / rename_sound: name(현재 이름) [+ new_name].',
    "replace_picture / replace_sound: 이름(name)으로 찾은 모양/소리의 파일만 바꿉니다(files[0]). ID와 이름이 그대로라 블록 연결이 끊기지 않습니다. 여러 개는 replacements=[{name, file}]. 그림 크기·썸네일·소리 길이도 갱신됩니다. 지우고 다시 넣으면 ID가 바뀌어 그 모양/소리를 가리키던 블록이 끊기니 파일 교체에는 이것을 쓰세요.",
    "온라인 엔트리: 그림 파일(add_picture files, replace_picture)은 엔트리 서버에 올려서 넣고(png·jpg·bmp·svg, 5MB 이하), 소리 파일(add_sound files, replace_sound)은 mp3로 바꿔 올립니다(10MB 이하). convert_sounds는 아직 안 됩니다.",
    "convert_sounds: mp3가 아닌 소리를 ID를 유지한 채 mp3로 바꿉니다(object 생략 시 작품 전체).",
    "check_refs: 없는 모양·소리·변수·리스트·신호·장면·오브젝트·함수를 가리키는 블록 목록(object 생략 시 작품 전체).",
  ].join('\n'),
  {
    object: z.string().optional().describe('오브젝트 이름 또는 id (convert_sounds / check_refs는 생략하면 작품 전체)'),
    action: z.enum(['add_picture', 'add_sound', 'remove_picture', 'remove_sound', 'rename_picture', 'rename_sound', 'replace_picture', 'replace_sound', 'convert_sounds', 'check_refs']),
    library_ids: z.array(z.string()).optional(),
    files: z.array(z.string()).optional(),
    name: z.string().optional(),
    new_name: z.string().optional(),
    replacements: z.array(z.object({ name: z.string(), file: z.string() })).optional().describe('replace_*: 여러 개를 한 번에 [{name, file}]'),
    keep_original: z.boolean().optional().describe('add_sound: mp3로 바꾸지 않고 원본 형식 그대로 넣기'),
  },
  async ({ object, action, library_ids = [], files = [], name, new_name, replacements, keep_original }) => {
    if (action === 'check_refs') return text(await bridge('checkRefs', object || null));
    if (isOnline() && action === 'convert_sounds') throw new Error(NO_UPLOAD_ONLINE);
    if (isOnline() && keep_original && files.some((f) => !audio.isMp3(f))) throw new Error('온라인 엔트리는 mp3 소리만 받습니다. keep_original 없이 다시 부르면 mp3로 바꿔서 올립니다.');
    if (action === 'convert_sounds') return text(await convertSounds(object));
    if (!object) throw new Error('object가 필요합니다.');
    const isSoundAction = action === 'add_sound' || action === 'replace_sound';
    const kinds = isSoundAction ? ['sounds', 'home'] : ['images', 'home'];
    if (action === 'replace_picture' || action === 'replace_sound') {
      const list = replacements && replacements.length ? replacements : name && files.length ? [{ name, file: files[0] }] : null;
      if (!list) throw new Error('name + files[0] 또는 replacements=[{name, file}]가 필요합니다.');
      const items = list.map((it) => {
        const f = findInput(it.file, kinds);
        if (!fs.existsSync(f)) throw new Error('파일 없음: ' + f);
        return { ref: it.name, file: f };
      });
      const temps = [];
      try {
        if (isSoundAction && !keep_original) {
          for (const it of items) {
            if (!audio.isMp3(it.file)) {
              it.file = await audio.toTempMp3(it.file);
              temps.push(it.file);
            }
          }
        }
        const r = !isOnline()
          ? await bridge('replaceAssets', object, isSoundAction ? 'sound' : 'picture', items)
          : isSoundAction
            ? await bridge('replaceAssets', object, 'sound', items.map((it) => ({ ref: it.ref, mp3: uploadSounds([it.file])[0] })))
            : await bridge('replaceAssets', object, 'picture', items.map((it) => ({ ref: it.ref, image: uploadImages([it.file])[0] })));
        if (temps.length) r.convertedToMp3 = temps.length;
        return text(r);
      } finally {
        temps.forEach(audio.cleanupTemp);
      }
    }
    const a = library_ids.length ? getAssets() : null;
    const absFiles = files.map((f) => findInput(f, kinds));
    absFiles.forEach((x) => {
      if (!fs.existsSync(x)) throw new Error('파일 없음: ' + x);
    });
    if (action === 'add_picture') {
      const lib = library_ids.map((id) => {
        const x = a.get('picture', id) || (a.get('sprite', id) || {}).pictures;
        if (!x) throw new Error('그림을 찾을 수 없음: ' + id);
        return x;
      }).flat();
      if (isOnline()) return text(await bridge('addPictures', object, { library: lib, images: uploadImages(absFiles) }));
      return text(await bridge('addPictures', object, { library: lib, files: absFiles }));
    }
    if (action === 'add_sound') {
      const lib = library_ids.map((id) => {
        const x = a.get('sound', id);
        if (!x) throw new Error('소리를 찾을 수 없음: ' + id);
        return x;
      });
      // wav etc. → mp3 (Entry's web player does not reliably play wav); the sound keeps the file's base name
      const temps = [];
      try {
        const use = [];
        for (const f of absFiles) {
          if (keep_original || audio.isMp3(f)) use.push(f);
          else {
            const mp3 = await audio.toTempMp3(f);
            temps.push(mp3);
            use.push(mp3);
          }
        }
        const r = isOnline()
          ? await bridge('addSounds', object, { library: lib, mp3: uploadSounds(use) })
          : await bridge('addSounds', object, { library: lib, files: use });
        if (temps.length) r.convertedToMp3 = temps.map((t) => path.basename(t));
        return text(r);
      } finally {
        temps.forEach(audio.cleanupTemp);
      }
    }
    if (action === 'remove_picture') return text(await bridge('removeAsset', object, 'picture', name));
    if (action === 'remove_sound') return text(await bridge('removeAsset', object, 'sound', name));
    if (action === 'rename_picture') return text(await bridge('renameAsset', object, 'picture', name, new_name));
    return text(await bridge('renameAsset', object, 'sound', name, new_name));
  }
);

// ---- scenes
tool(
  server,
  'entry_scene',
  [
    "장면 관리: add(name), rename(scene,name), select(scene), delete(scene), move(scene,index), duplicate(scene,name).",
    "duplicate: scene(복제할 원본 장면, 생략 시 현재 장면)의 모든 오브젝트(코드·모양·소리 포함)를 name으로 된 새 장면에 그대로 복제. 엔트리가 오브젝트 이름이 겹치지 않도록 자동으로 번호를 붙이며(예: 엔트리봇 → 엔트리봇1), 결과의 clonedObjects(새 id/이름 목록)로 확인할 수 있습니다. 시작/게임/결과처럼 비슷한 장면을 템플릿으로 만들 때 유용.",
    "오브젝트는 '현재 선택된 장면'에 추가되므로, 다른 장면에 넣으려면 entry_add_object의 scene 인자를 쓰세요.",
  ].join('\n'),
  { action: z.enum(['add', 'rename', 'select', 'delete', 'move', 'duplicate']), scene: z.string().optional(), name: z.string().optional(), index: z.number().int().optional() },
  async (a) => text(await bridge('sceneOp', a))
);

// ---- data
batchTool(
  server,
  'entry_data',
  [
    '변수/리스트/신호 관리.',
    "kind='variable'|'slide'|'list'|'message'. action='add'|'set'|'rename'|'delete'.",
    "variable: value(초기값), visible(무대에 표시), x,y(변수 창 왼쪽 위 모서리의 무대 좌표, 위가 +. 예: 왼쪽 위 구석은 x:-230, y:125), scope('global' 또는 오브젝트 이름=그 오브젝트 전용 지역변수), isCloud(true면 클라우드 변수 — 작품이 공유된 뒤에도 값이 서버에 보존됨, 로컬 오프라인 테스트 중엔 일반 변수처럼 동작).",
    "realTime(true면 실시간 변수/리스트 — 엔트리 웹에 올린 작품에서 여러 사람이 같은 값을 실시간으로 공유. 전역(global)에서만 가능, isCloud와 함께 쓸 수 없음). 주의: 오프라인 앱은 엔트리 서버에 연결되지 않아 실시간 변수 값이 실행 중에 바뀌지 않습니다(처음 값 그대로). 실시간 변수를 쓰는 부분은 오프라인에서 검증할 수 없으니 엔트리 웹에 올려서 확인하도록 사용자에게 알리세요.",
    "slide: variable과 동일하되 무대에 슬라이더로 표시됨(kind만 다름).",
    'list: items(초기 항목 배열), visible, x, y, width, height.',
    'message: name만.',
    '파이썬 코드로 스크립트를 넣으면 쓰인 변수/리스트/신호는 자동 생성되지만, 초기값·표시여부·위치는 여기서 정하세요.',
  ].join('\n'),
  {
    kind: z.enum(['variable', 'slide', 'list', 'message']),
    action: z.enum(['add', 'set', 'rename', 'delete']),
    name: z.string(),
    new_name: z.string().optional(),
    value: z.union([z.string(), z.number()]).optional(),
    items: z.array(z.union([z.string(), z.number()])).optional(),
    scope: z.string().optional(),
    visible: z.boolean().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    is_cloud: z.boolean().optional().describe('true면 클라우드 변수로 생성 (variable/slide만 해당)'),
    real_time: z.boolean().optional().describe('true면 실시간 변수/리스트로 생성 (variable/slide/list, 전역만). 오프라인에선 값이 바뀌지 않음'),
  },
  'entries',
  (a) => bridge('dataOp', Object.assign({}, a, { newName: a.new_name, isCloud: a.is_cloud, isRealTime: a.real_time }))
);

// ---- functions
tool(
  server,
  'entry_define_function',
  [
    '함수(나만의 블록) 정의/재정의. 블록 모드용.',
    "params: ['이름', ...] 또는 [{name, type:'string'|'boolean'}] (문자/숫자 값 또는 판단 값). {label:'텍스트'}를 끼우면 블록 모양 중간에 글자 삽입.",
    "body: compact 블록 배열. 본문에서 매개변수는 {\"type\":\"param\",\"name\":\"h\"}로 참조.",
    "kind='value'면 값 반환 함수: return_value에 반환할 값/블록.",
    "local_variables: ['i', ...] 함수 지역변수 → 본문에서 {\"type\":\"local_get\",\"name\":\"i\"}, {\"type\":\"local_set\",\"name\":\"i\",\"value\":0}.",
    "호출: 스크립트에서 {\"type\":\"call\",\"function\":\"함수이름\",\"params\":[인자...]}.",
    "(엔트리파이썬에서는 entry_set_script의 python 안에 def 함수(인자): 를 쓰면 일반 함수가 자동 생성됩니다)",
  ].join('\n'),
  {
    name: z.string(),
    params: z.array(z.any()).optional(),
    kind: z.enum(['normal', 'value']).optional(),
    body: BlockArray.optional(),
    return_value: z.any().optional(),
    local_variables: z.array(z.any()).optional(),
  },
  async ({ name, params, kind, body, return_value, local_variables }) => text(await bridge('defineFunction', { name, params, kind, body, returnValue: return_value, localVariables: local_variables }))
);

// ---- scripts
batchTool(
  server,
  'entry_set_script',
  [
    '오브젝트의 코드를 설정합니다. python 또는 blocks 중 하나를 주세요.',
    "python: 엔트리파이썬 코드(이벤트는 def when_start():, def when_press_key(\"space\"): 등). 엔트리 자체 변환기로 블록으로 바뀌며, 쓰인 변수/리스트/신호/함수가 자동 생성됩니다. 'import Entry'는 생략 가능.",
    "blocks: 스레드 배열 [[이벤트블록, 블록, ...], [...]] (compact 형식, entry_guide 참고). 숫자/문자 리터럴, 드롭다운은 값 또는 이름(변수/신호/오브젝트/모양/소리/장면 이름 → id 자동 변환).",
    "mode='replace'(기본: 기존 코드 전부 교체) | 'append'(기존 코드 뒤에 스레드 추가).",
    '결과의 warnings를 반드시 확인하세요(없는 모양/변수 등).',
    "바꾸기 전 코드는 작업폴더/backup/scripts에 자동 백업됩니다(오브젝트마다 최근 20개, 결과의 backup). 되돌리기: restore='last'(마지막으로 바꾸기 전 코드), restore='list'(백업 목록), restore='<백업 파일 이름>'. 되돌릴 때도 그 직전 코드를 백업합니다.",
  ].join('\n'),
  {
    object: z.string().describe('오브젝트 이름 또는 id'),
    python: z.string().optional(),
    blocks: BlockArray.optional(),
    mode: z.enum(['replace', 'append']).optional(),
    restore: z.string().optional().describe("백업에서 되돌리기: 'last' | 'list' | 백업 파일 이름"),
  },
  'scripts',
  async ({ object, python, blocks, mode = 'replace', restore }) => {
    if (restore) {
      const cur = await bridge('scriptBackup', object);
      const files = scriptBackups(cur);
      if (restore === 'list') {
        return {
          object: cur.name,
          folder: SCRIPT_BACKUP,
          backups: files
            .slice()
            .reverse()
            .map((f) => {
              let blocks;
              try {
                blocks = JSON.parse(fs.readFileSync(path.join(SCRIPT_BACKUP, f), 'utf8')).blocks;
              } catch (e) {}
              return { file: f, blocks };
            }),
        };
      }
      let file;
      if (restore === 'last') {
        const plain = files.filter((f) => !f.endsWith('__before-restore.json'));
        if (!plain.length) throw new Error(`"${cur.name}"의 코드 백업이 없습니다 (${SCRIPT_BACKUP}).`);
        file = path.join(SCRIPT_BACKUP, plain[plain.length - 1]);
      } else file = path.isAbsolute(restore) ? restore : path.join(SCRIPT_BACKUP, restore);
      if (!fs.existsSync(file)) throw new Error('백업 파일 없음: ' + file);
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const before = await backupScript(object, 'before-restore');
      const r = await bridge('loadRawScript', object, data.threads);
      r.restoredFrom = path.basename(file);
      if (before) r.backupOfReplaced = path.basename(before);
      return r;
    }
    if (python === undefined && blocks === undefined) throw new Error('python 또는 blocks 중 하나가 필요합니다.');
    let backup = null;
    try {
      backup = await backupScript(object);
    } catch (e) {
      if (/찾을 수 없습니다/.test(e.message)) throw e;
    }
    let r;
    try {
      r = await bridge('setScript', { object, python, blocks, mode });
    } catch (e) {
      // nothing changed: drop the backup so restore='last' keeps pointing at a real earlier version
      if (backup) fs.rmSync(backup, { force: true });
      throw e;
    }
    if (backup) r.backup = path.basename(backup);
    return r;
  }
);

tool(
  server,
  'entry_get_script',
  [
    "오브젝트 코드 읽기. format='blocks'(compact JSON, entry_set_script에 그대로 넣을 수 있음) | 'python'(엔트리파이썬) | 'raw'(엔트리 원본 JSON).",
    '긴 코드는 일부만 읽으세요: thread(스레드 번호 또는 [처음, 끝]), event(첫 블록 종류 예: when_message_cast, 또는 신호 이름), search(블록 JSON/파이썬에 든 글자). 결과가 max_chars(기본 40000자)를 넘으면 스레드 단위로 나눠 주고 nextOffset을 알려 줍니다(offset으로 이어 읽기).',
  ].join('\n'),
  {
    object: z.string(),
    format: z.enum(['blocks', 'python', 'raw']).optional(),
    thread: z.union([z.number().int(), z.array(z.number().int()).length(2)]).optional(),
    event: z.string().optional(),
    search: z.string().optional(),
    offset: z.number().int().optional(),
    max_chars: z.number().int().optional(),
  },
  async ({ object, format = 'blocks', thread, event, search, offset, max_chars }) => text(await bridge('getScript', object, format, { thread, event, search, offset, maxChars: max_chars }))
);

tool(
  server,
  'entry_block_reference',
  [
    '블록 사전(실행 중인 엔트리에서 직접 읽음). 인자 없이 호출하면 카테고리 목록.',
    "category: start, flow, moving, looks, brush, text, sound, judgement, calc, variable, func, analysis, ai_utilize, expansion, arduino.",
    'query: 블록 type/한글 문구/파이썬 문법 검색(공백=AND). types: 특정 블록 type들의 상세.',
    '결과: type, text(블록 문구; [KEY]=입력칸), args(입력칸 순서·종류·옵션·기본값), statements(내부 블록 묶음 수), python(엔트리파이썬 문법).',
  ].join('\n'),
  {
    category: z.string().optional(),
    query: z.string().optional(),
    types: z.array(z.string()).optional(),
    detail: z.boolean().optional(),
    limit: z.number().int().optional(),
    include_hidden: z.boolean().optional(),
  },
  async ({ category, query, types, detail, limit, include_hidden }) => text(await bridge('blockReference', { category, query, types, detail, limit, includeHidden: include_hidden }))
);

tool(
  server,
  'entry_set_coding_mode',
  "엔트리 화면의 코딩 모드 전환: 'block'(블록코딩) | 'python'(엔트리파이썬 텍스트 편집 화면). 코드 자체는 동일하며 표시 방식만 바뀝니다. 파이썬 모드는 일부 블록(값 반환 함수, 지역변수 함수 등)을 지원하지 않습니다.",
  { mode: z.enum(['block', 'python']) },
  async ({ mode }) => text(await bridge('setCodingMode', mode))
);

// ---- runtime
tool(
  server,
  'entry_run',
  [
    "작품 실행 제어. action='start'(시작하기 버튼), 'stop', 'restart', 'wait'(실행 중인 작품을 그대로 두고 기다리기만). 실행은 첫 장면에서 시작합니다(scene으로 장면 지정, scene='current'면 편집기에서 선택한 장면). 정지하면 실행 전 변수/리스트 값으로 되돌아갑니다.",
    'wait_ms만큼 기다린 뒤 결과를 돌려줍니다. 정해진 시간 대신 조건을 기다리려면 until(조건 하나 또는 배열, 기본은 모두 만족, until_any=true면 하나라도)과 timeout_ms(기본 10000, 최대 600000)를 주세요. 조건은 엔트리 안에서 약 10ms마다 확인합니다:',
    "{variable:'단계', op:'==', value:3} (op: == != > >= < <= contains, 오브젝트 지역 변수는 object 추가) / {list:'목록', op:'>=', value:5}(길이) / {list:'목록', value:'사과'}(포함) / {object:'주인공', prop:'x'|'y'|'size'|'direction'|'rotation'|'visible'|'picture'|'text'|'saying'|'clones', op, value} / {scene:'결과'} / {engine:'stop'} / {answer_waiting:true} / {sound_played:'소리이름'}",
    '결과의 until.met(조건 만족 여부), ms(걸린 시간), values(그때 값)를 확인하세요. 작품이 멈추면 바로 끝납니다. sounds=true면 이번 실행에서 재생된 소리 기록도 줍니다.',
    '에러/경고 로그는 항상 포함됩니다. 토큰 절약을 위해 screenshot/state는 기본 false — 눈으로 확인해야 할 때만 screenshot=true, 변수/오브젝트 값이 필요할 때만 state=true로 켜세요.',
    "테스트 실행은 기본으로 음소거(mute)하고, 정지하면(사용자가 멈춰도) 소리가 돌아옵니다. 사용자가 소리를 들으며 해 볼 실행은 mute=false. action='step'은 실행 중인 작품을 일시정지하고 frames만큼 프레임을 직접 넘깁니다(창이 가려져 엔진이 느릴 때, 특정 순간을 찍을 때. 기다리기 블록도 한 프레임씩 흐름). 다시 돌리려면 action='resume'.",
  ].join('\n'),
  {
    action: z.enum(['start', 'stop', 'restart', 'wait', 'step', 'resume']),
    scene: z.string().optional().describe("시작할 장면 이름 (기본: 첫 장면, 'current': 지금 선택된 장면)"),
    wait_ms: z.number().int().optional(),
    until: z.union([z.record(z.string(), z.any()), z.array(z.record(z.string(), z.any()))]).optional().describe('기다릴 조건 (설명 참고)'),
    until_any: z.boolean().optional(),
    timeout_ms: z.number().int().optional().describe('until의 최대 대기 시간 (기본 10000)'),
    sounds: z.boolean().optional().describe('이번 실행에서 재생된 소리 기록 포함'),
    screenshot: z.boolean().optional(),
    state: z.boolean().optional(),
    mute: z.boolean().optional().describe('start/restart: 테스트 소리 끄기 (기본 true)'),
    frames: z.number().int().optional().describe('step: 넘길 프레임 수 (기본 1, 최대 600)'),
  },
  async ({ action, scene, wait_ms = 1000, until, until_any, timeout_ms, sounds = false, screenshot = false, state = false, mute = true, frames }) => {
    await ensureConnected();
    await sleep(50);
    const logStart = cdp.markLogs();
    const bridgeLogStart = await cdp.call('isReady').then(() => cdp.evaluate('window.__entryMcp.logs.length'));
    const res = {};
    if (action === 'stop' || action === 'restart') {
      const s = await bridge('stop');
      if (s.restoredValues) res.restoredValues = s.restoredValues;
    }
    if (action === 'start' || action === 'restart') {
      if (await bridge('testMute', mute !== false)) res.muted = true;
      const r = await bridge('run', { scene });
      if (r.scene) res.scene = r.scene;
    }
    if (action === 'resume') res.resumed = (await bridge('resumeRun')) === 'run';
    if (action === 'step') {
      res.step = await bridge('stepFrames', frames || 1);
    } else if (action !== 'stop') {
      if (until) res.until = await waitUntilLoop(until, until_any, timeout_ms);
      else if (wait_ms > 0) await sleep(Math.min(wait_ms, 60000));
    }
    const content = [];
    res.engine = (await bridge('runtimeState', { objects: [] })).engine;
    if (sounds) res.sounds = await bridge('soundState', { loaded: false });
    if (state) Object.assign(res, await bridge('runtimeState'));
    const logs = cdp.logs.slice(logStart).filter((l) => /error|exception/i.test(l.level) && Date.now() - l.t < 120000);
    const toasts = await cdp.evaluate(`window.__entryMcp.logs.slice(${bridgeLogStart})`);
    if (logs.length || (toasts && toasts.length)) res.logs = [...(toasts || []), ...logs].map(logLine).slice(-30);
    if (action !== 'stop' && action !== 'step') {
      const vis = await onlineVisibility();
      if (vis) res.warning = vis;
    }
    content.push({ type: 'text', text: JSON.stringify(res) });
    if (screenshot) content.push(await stageScreenshot('stage'));
    return { content };
  }
);

tool(
  server,
  'entry_screenshot',
  [
    "화면 캡처. target='stage'(실행 화면만, 기본값, 이미지 작음) | 'window'(엔트리 전체 창: 블록 편집기 포함, 이미지 훨씬 큼 — 편집기 자체를 봐야 할 때만). save_as를 주면 작업폴더/screenshots에 PNG로도 저장.",
    '움직임·깜박임·전환처럼 한 장으로 안 보이는 것은 frames(2~60장)와 interval_ms(기본 100, 최소 16 = 한 프레임)로 무대를 여러 번 찍어 한 장의 시트 PNG로 받으세요(각 칸에 번호와 시작부터 지난 ms 표시, 작업폴더/screenshots에 저장). 실행 중일 때 쓰세요. columns(열 수), cell_width(칸 너비, 기본 240).',
  ].join('\n'),
  {
    target: z.enum(['stage', 'window']).optional(),
    save_as: z.string().optional(),
    frames: z.number().int().optional(),
    interval_ms: z.number().int().optional(),
    columns: z.number().int().optional(),
    cell_width: z.number().int().optional(),
  },
  async ({ target = 'stage', save_as, frames, interval_ms = 100, columns, cell_width }) => {
    await ensureConnected();
    if (frames) {
      const n = Math.max(2, Math.min(frames, 60));
      const iv = Math.max(16, interval_ms);
      if (n * iv > 60000) throw new Error(`frames × interval_ms가 60초를 넘습니다 (${n} × ${iv}ms). 장수나 간격을 줄이세요.`);
      const fr = await bridgeT(n * iv + 30000, 'captureFrames', { frames: n, intervalMs: iv, columns, cellWidth: cell_width });
      let out = wpath(save_as || `frames_${stampNow()}.png`, 'screenshots');
      if (!/\.png$/i.test(out)) out += '.png';
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, Buffer.from(fr.png, 'base64'));
      const info = { saved: out, frames: fr.frames, intervalMs: fr.intervalMs, times: fr.times, grid: `${fr.columns}×${fr.rows}`, engine: fr.engine };
      const late = fr.times.some((t, i) => t - i * fr.intervalMs > Math.max(50, fr.intervalMs));
      if (late) info.note = '일부 칸이 예정보다 늦게 찍혔습니다(times 참고). 엔트리 창이 가려져 있으면 느려질 수 있습니다.';
      if (fr.engine !== 'run') info.note = (info.note ? info.note + ' ' : '') + '작품이 실행 중이 아니라서 같은 화면이 반복됩니다.';
      const vis = await onlineVisibility();
      if (vis) info.warning = vis;
      return { content: [{ type: 'text', text: JSON.stringify(info) }, { type: 'image', data: fr.png, mimeType: 'image/png' }] };
    }
    const img = await stageScreenshot(target);
    const content = [img];
    if (save_as) {
      let out = wpath(save_as, 'screenshots');
      if (!/\.png$/i.test(out)) out += '.png';
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, Buffer.from(img.data, 'base64'));
      content.unshift({ type: 'text', text: 'saved: ' + out });
    }
    return { content };
  }
);

tool(
  server,
  'entry_runtime_state',
  '실행 상태 조회: 엔진 상태, 변수/리스트 값, 지금 장면 오브젝트의 위치/크기/방향/모양/말풍선/복제본 수, 대답 값. variables/lists/objects에 이름 목록을 주면 그것만 돌려줍니다(하나라도 주면 주지 않은 항목은 빠짐 — 예: variables:["점수"]만 주면 점수 값만). sounds=true면 이번 실행에서 재생된 소리 기록(시작부터 ms, 소리, 오브젝트, 성공 여부, 모든 소리 멈춤)과 아직 로드되지 않은 소리 목록(notLoaded)을 줍니다(sounds만 주면 소리 정보만).',
  { variables: z.array(z.string()).optional(), lists: z.array(z.string()).optional(), objects: z.array(z.string()).optional(), sounds: z.boolean().optional() },
  async ({ variables, lists, objects, sounds }) => {
    const filtered = [variables, lists, objects].some(Array.isArray);
    if (sounds && !filtered) {
      const st = await bridge('runtimeState', { objects: [] });
      return text({ engine: st.engine, scene: st.scene, sounds: await bridge('soundState') });
    }
    const st = await bridge('runtimeState', { variables, lists, objects });
    if (sounds) st.sounds = await bridge('soundState');
    return text(st);
  }
);

tool(
  server,
  'entry_find_usage',
  '이름으로 변수·리스트·신호·함수·모양·소리·오브젝트·장면을 쓰는 곳(오브젝트와 스레드 번호, 또는 함수 이름)을 찾습니다. 지우거나 이름을 바꾸거나 교체하기 전에 확인하세요. 같은 이름이 여러 종류에 있으면 kind로 좁히세요. 스레드 번호는 entry_get_script의 thread와 같습니다.',
  {
    name: z.string().optional(),
    kind: z.enum(['variable', 'list', 'message', 'function', 'picture', 'sound', 'object', 'scene']).optional(),
    unused: z.boolean().optional().describe('true: 이름 대신 작품 전체에서 안 쓰는 변수·리스트·신호·함수(쓰기만 하는 변수, 보내기만/받기만 하는 신호, 호출 없는 함수 포함)를 찾기'),
  },
  async ({ name, kind, unused }) => {
    if (unused) return text(await bridge('unusedData'));
    if (!name) throw new Error('name이 필요합니다 (작품 전체의 안 쓰는 것을 찾으려면 unused:true).');
    return text(await bridge('findUsage', name, kind));
  }
);

tool(
  server,
  'entry_watch',
  "실행 중 값을 일정 시간 지켜봅니다(entry_eval_js로 반복문을 짜거나 runtime_state를 여러 번 부르는 대신 사용). objects의 props(기본 x,y,picture,visible / 가능: x,y,size,direction,rotation,visible,picture,text,saying,clones), variables 값, lists 길이를 interval_ms마다 duration_ms 동안 기록해 항목별로 요약합니다: 숫자는 first/last/min/max/changes/maxStep(한 번에 가장 크게 바뀐 양 — 순간이동·떨림 확인), 그 밖은 나온 값별 횟수(seen)와 바뀐 순서(timeline: 값@ms). start=true면 실행을 시작하고 바로 지켜봅니다. 실행이 멈추면 일찍 끝납니다.",
  {
    objects: z.array(z.string()).optional(),
    props: z.array(z.string()).optional(),
    variables: z.array(z.string()).optional(),
    lists: z.array(z.string()).optional(),
    duration_ms: z.number().int().optional().describe('기본 2000, 최대 30000'),
    interval_ms: z.number().int().optional().describe('기본 50, 16~1000'),
    start: z.boolean().optional(),
    scene: z.string().optional().describe('start=true일 때 시작할 장면'),
  },
  async (a) => {
    await ensureConnected();
    const logStart = cdp.markLogs();
    const res = await bridgeT(Math.min(Number(a.duration_ms) || 2000, 30000) + 60000, 'watch', a);
    const logs = cdp.logs.slice(logStart).filter((l) => /error|exception/i.test(l.level));
    if (logs.length) res.logs = logs.slice(-10).map(logLine);
    const vis = await onlineVisibility();
    if (vis) res.warning = vis;
    return text(res);
  }
);

tool(
  server,
  'entry_input',
  [
    '실행 중인 작품에 사용자 입력을 보냅니다(게임 테스트용). events를 순서대로 실행.',
    "{type:'key', key:'space'|'left'|'a'|..., duration_ms?:누르고 있을 시간(기본 100)}",
    "{type:'key_down'|'key_up', key}",
    "{type:'click', x, y} (무대 좌표, 오브젝트/마우스 클릭 이벤트 발생)",
    "{type:'mouse_move', x, y}",
    "{type:'mouse_down'|'mouse_up', x, y}",
    "{type:'text', text, submit?:true} (묻고 기다리기 대답 입력)",
    "{type:'wait', ms}",
    "{type:'wait_until', until:{...}, any?:false, timeout_ms?:10000} (조건이 될 때까지 기다리기, 조건 형식은 entry_run의 until과 같음)",
    "{type:'signal', name} (신호 보내기: 그 신호를 받는 코드를 바로 실행)",
    "{type:'object_click', object, duration_ms?} (좌표와 상관없이 그 오브젝트를 클릭한 것으로: '오브젝트를 클릭했을 때' 실행)",
    '결과의 received에 입력마다 실제로 시작된 스크립트(오브젝트: 이벤트)가 나옵니다. 비어 있으면 그 입력을 받는 코드가 없거나 실행 중이 아닙니다. 엔트리는 글 입력칸에 포커스가 있으면 키 이벤트를 무시하므로, 시작 전에 포커스를 풀어 줍니다(focusReleased).',
    '토큰 절약을 위해 screenshot/state는 기본 false — 결과를 눈으로/값으로 확인해야 할 때만 켜세요.',
  ].join('\n'),
  { events: z.array(z.record(z.string(), z.any())), screenshot: z.boolean().optional(), state: z.boolean().optional() },
  async ({ events, screenshot = false, state = false }) => {
    await ensureConnected();
    const rect = await bridge('stageRect');
    const released = await bridge('releaseFocus');
    const done = [];
    const labels = [];
    const waits = [];
    await bridge('probeStart');
    let rec;
    try {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const t = ev.type;
        await bridge('probeStep', i);
        if (t === 'wait') await sleep(Math.min(Number(ev.ms) || 0, 30000));
        else if (t === 'wait_until') waits.push(Object.assign({ step: i }, await waitUntilLoop(ev.until, ev.any, ev.timeout_ms)));
        else if (t === 'key' || t === 'key_down' || t === 'key_up') {
          const kc = keyCodeOf(ev.key);
          const keyName = KEY_NAMES[kc] || String.fromCharCode(kc).toLowerCase();
          if (t !== 'key_up') await cdp.key('rawKeyDown', kc, keyName);
          if (t === 'key') await sleep(Math.min(Number(ev.duration_ms) || 100, 30000));
          if (t !== 'key_down') await cdp.key('keyUp', kc, keyName);
          if (t !== 'key_up') labels[i] = `${t} ${ev.key}`;
        } else if (t === 'click' || t === 'mouse_down' || t === 'mouse_up' || t === 'mouse_move') {
          const { cx, cy } = stageToClient(rect, ev.x || 0, ev.y || 0);
          await cdp.mouse('mouseMoved', cx, cy);
          if (t === 'click' || t === 'mouse_down') await cdp.mouse('mousePressed', cx, cy);
          if (t === 'click') await sleep(60);
          if (t === 'click' || t === 'mouse_up') await cdp.mouse('mouseReleased', cx, cy);
          if (t !== 'mouse_move') labels[i] = `${t} (${ev.x || 0}, ${ev.y || 0})`;
        } else if (t === 'text') {
          const ans = await bridge('submitAnswer', { text: String(ev.text), submit: ev.submit });
          if (!ans.answered && ans.waiting === false) throw new Error(ans.note);
        } else if (t === 'signal') {
          await bridge('fireSignal', String(ev.name));
          labels[i] = `signal ${ev.name}`;
        } else if (t === 'object_click') {
          await bridge('fireObjectClick', String(ev.object), ev.duration_ms);
          labels[i] = `object_click ${ev.object}`;
        } else throw new Error('알 수 없는 이벤트 type: ' + t);
        done.push(t);
      }
    } finally {
      rec = await bridge('probeStop').catch(() => ({}));
    }
    const received = [];
    labels.forEach((label, i) => {
      if (!label) return;
      const started = Object.entries(rec[i] || {}).flatMap(([event, who]) => Object.entries(who).map(([obj, n]) => `${obj}: ${event}${n > 1 ? ' ×' + n : ''}`));
      received.push(started.length ? { input: label, started } : { input: label, started: [], note: '이 입력으로 시작된 스크립트가 없습니다 (받는 코드가 없거나 실행 중이 아님. "키가 눌러져 있는가" 같은 판단 블록은 여기 나오지 않음)' });
    });
    const content = [];
    const res = { done };
    if (released) res.focusReleased = released;
    if (received.length) res.received = received;
    if (waits.length) res.waits = waits;
    const vis = await onlineVisibility();
    if (vis) res.warning = vis;
    if (state) res.state = await bridge('runtimeState');
    content.push({ type: 'text', text: JSON.stringify(res) });
    if (screenshot) content.push(await stageScreenshot('stage'));
    return { content };
  }
);

tool(server, 'entry_logs', '엔트리 앱의 콘솔 로그/예외/토스트 경고 메시지를 봅니다(디버깅용).', { clear: z.boolean().optional(), errors_only: z.boolean().optional() }, async ({ clear, errors_only }) => {
  await ensureConnected();
  await cdp.call('isReady');
  const toasts = await cdp.evaluate('window.__entryMcp.logs.slice(-50)');
  let logs = cdp.logs;
  if (errors_only) logs = logs.filter((l) => /error|exception|warn/i.test(l.level));
  // newest 40 (each up to 500 chars); repeats were folded into one line when captured
  const r = { toasts: (toasts || []).map(logLine), console: logs.slice(-40).map((l) => `[${l.level}] ${l.text.slice(0, 500)}${l.repeat ? ` (×${l.repeat})` : ''}`) };
  if (logs.length > 40) r.older = logs.length - 40;
  if (cdp.noise) r.ignored = `엔트리 페이지가 스스로 찍는 메시지 ${cdp.noise}개는 뺐습니다`;
  if (clear) {
    cdp.logs = [];
    cdp.noise = 0;
    cdp.foldFloor = 0;
    await cdp.evaluate('window.__entryMcp.logs.length=0');
  }
  return text(r);
});

// entry_eval_js runs as a job inside the page. A slow script is not reported as failed while it keeps
// running (a retry would apply the same change twice), and a second script waits for the first.
const JOB_LOCK_MS = 10 * 60 * 1000; // a job running longer than this is taken as hung and no longer blocks
tool(
  server,
  'entry_eval_js',
  '고급: 엔트리 렌더러에서 JavaScript를 직접 실행합니다(전역 Entry 객체, window.__entryMcp 헬퍼 사용 가능). async 함수 본문으로 실행되며 return 값이 JSON으로 반환됩니다. 다른 도구로 불가능한 경우에만 사용하세요(실행 중 값을 시간에 따라 지켜보는 반복문은 entry_watch로). 오래 걸리면(wait_ms, 기본 60초) 실패 대신 {job_id, state:"running"}을 돌려주니, 같은 코드를 다시 보내지 말고 job_id로 결과를 받으세요. 앞 작업이 끝나기 전에는 새 코드를 받지 않습니다.',
  {
    code: z.string().optional(),
    job_id: z.string().optional().describe('아직 실행 중이던 작업의 결과 받기'),
    wait_ms: z.number().int().optional().describe('결과를 기다릴 최대 시간 (기본 60000, 최대 110000)'),
  },
  async ({ code, job_id, wait_ms }) => {
    await ensureConnected();
    await cdp.call('isReady');
    const wait = Math.max(500, Math.min(Number(wait_ms) || 60000, 110000));
    let id = job_id;
    if (!id) {
      if (!code) throw new Error('code 또는 job_id가 필요합니다.');
      const busy = await cdp.evaluate(`(()=>{const J=window.__mcpJobs||{};return Object.keys(J).find(k=>J[k].state==='running'&&Date.now()-J[k].t0<${JOB_LOCK_MS})||null})()`);
      if (busy) throw new Error(`앞의 entry_eval_js 작업(${busy})이 아직 실행 중입니다. 같은 수정을 다시 보내지 말고 entry_eval_js {job_id:"${busy}"}로 끝날 때까지 기다리세요.`);
      id = 'j' + Date.now().toString(36);
      // a syntax error in the code fails right here, before any job exists
      await cdp.evaluate(
        `(()=>{const J=window.__mcpJobs=window.__mcpJobs||{};const j=J[${JSON.stringify(id)}]={state:'running',t0:Date.now()};(async()=>{ ${code}
})().then(r=>{j.state='done';j.result=r;j.t1=Date.now()},e=>{j.state='error';j.error=String((e&&e.stack)||e);j.t1=Date.now()});return true})()`
      );
    }
    const t0 = Date.now();
    for (;;) {
      const key = JSON.stringify(id);
      const st = await cdp.evaluate(
        `(()=>{const J=window.__mcpJobs||{};const j=J[${key}];if(!j)return {state:'missing'};if(j.state==='running')return {state:'running',ms:Date.now()-j.t0};delete J[${key}];return {state:j.state,result:j.result,error:j.error}})()`
      );
      if (st.state === 'missing') throw new Error(`작업 ${id}가 없습니다 (결과를 이미 받았거나, 페이지가 새로 열려 사라졌습니다).`);
      if (st.state === 'done') return text(st.result === undefined ? 'undefined' : st.result);
      if (st.state === 'error') throw new Error(String(st.error).slice(0, 1500));
      if (Date.now() - t0 >= wait) return text({ job_id: id, state: 'running', ms: st.ms, note: '아직 실행 중입니다. 같은 코드를 다시 보내지 말고 entry_eval_js {job_id}로 결과를 받으세요.' });
      await sleep(Math.min(500, 30 + (Date.now() - t0) / 8));
    }
  }
);

// ------------------------------------------------------------------ start
(async () => {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // the client went away: do not linger (the online port would otherwise stay taken)
  process.stdin.on('end', () => setTimeout(() => process.exit(0), 200));
})();
