// Entry MCP 연결 — service worker.
// Connects to the local entry-offline-mcp server (ws://127.0.0.1:9334-9338) and relays a small, fixed set of
// Chrome DevTools Protocol commands to ONE online Entry workspace tab (https://playentry.org/ws/...).
// Nothing else is reachable: other sites, other tabs and other CDP commands are refused here.
'use strict';

const PORTS = [9334, 9335, 9336, 9337, 9338];
const WS_RE = /^https:\/\/playentry\.org\/ws(\/|\?|#|$)/;
const NEW_URL = 'https://playentry.org/ws/new';
const ALLOWED = new Set([
  'Runtime.enable',
  'Runtime.evaluate',
  'Page.enable',
  'Page.captureScreenshot',
  'Input.dispatchKeyEvent',
  'Input.dispatchMouseEvent',
  'Input.insertText',
]);
const FORWARD = new Set(['Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Runtime.executionContextsCleared', 'Page.loadEventFired', 'Page.javascriptDialogOpening', 'Page.javascriptDialogClosed']);
const VERSION = chrome.runtime.getManifest().version;

const conns = new Map(); // port -> { ws, open }
let attached = null; // tabId the debugger is attached to
const restored = chrome.storage.session.get({ attached: null }).then(async (s) => {
  if (s.attached === null) return;
  // the service worker may have been restarted while still attached
  const targets = await chrome.debugger.getTargets();
  if (targets.some((t) => t.tabId === s.attached && t.attached)) attached = s.attached;
  else await chrome.storage.session.set({ attached: null });
});

// ------------------------------------------------------------------ server connections
const openConns = () => [...conns.values()].filter((c) => c.open && c.ws.readyState === WebSocket.OPEN);

const lastTry = new Map(); // port -> time of the last attempt (no need to knock on empty ports every tick)
// a failed WebSocket shows up as an error on chrome://extensions; a failed fetch does not.
// So: ask "is a server there?" with fetch first, and open the WebSocket only when it answers.
async function probe(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/entry-mcp/ping`, { mode: 'no-cors', cache: 'no-store' });
    return true;
  } catch (e) {
    return false;
  }
}
function connectAll() {
  const now = Date.now();
  for (const port of PORTS) {
    if (conns.has(port) || now - (lastTry.get(port) || 0) < 2500) continue;
    lastTry.set(port, now);
    conns.set(port, { probing: true, open: false, ws: { readyState: -1 } });
    probe(port).then((up) => {
      conns.delete(port);
      if (up) openConn(port);
    });
  }
}

function openConn(port) {
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/entry-mcp`);
  } catch (e) {
    return;
  }
  const c = { ws, port, open: false };
  conns.set(port, c);
  ws.onopen = () => {
    c.open = true;
    send(c, { type: 'hello', version: VERSION });
    updateBadge();
  };
  ws.onmessage = (ev) => onMessage(c, ev.data);
  ws.onerror = () => {};
  ws.onclose = async () => {
    conns.delete(port);
    // no AI connected any more: release the tab (removes Chrome's "debugging this browser" bar)
    if (c.open && !openConns().length) await detach();
    updateBadge();
  };
}

function send(c, msg) {
  try {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
  } catch (e) {}
}
const broadcast = (msg) => openConns().forEach((c) => send(c, msg));

async function onMessage(c, data) {
  let m;
  try {
    m = JSON.parse(data);
  } catch (e) {
    return;
  }
  if (m.type === 'ping') return send(c, { type: 'pong' });
  if (!m.id) return;
  try {
    send(c, { id: m.id, result: await handle(m) });
  } catch (e) {
    send(c, { id: m.id, error: String((e && e.message) || e) });
  }
}

async function handle(m) {
  await restored;
  if (m.type === 'status') return status();
  if (m.type === 'attach') return attach();
  if (m.type === 'open') return openWorkspace(m.url);
  if (m.type === 'focus') return focusTab();
  if (m.type === 'detach') {
    await detach();
    return true;
  }
  if (m.type === 'cdp') return command(m.method, m.params || {});
  throw new Error('알 수 없는 요청: ' + m.type);
}

// ------------------------------------------------------------------ the Entry tab
async function enabled() {
  return (await chrome.storage.local.get({ enabled: true })).enabled;
}

async function entryTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://playentry.org/*' });
  return tabs.filter((t) => WS_RE.test(t.url || t.pendingUrl || ''));
}

async function pickTab() {
  const tabs = await entryTabs();
  if (!tabs.length) return null;
  const { preferred } = await chrome.storage.session.get({ preferred: null });
  return tabs.find((t) => t.id === attached) || tabs.find((t) => t.id === preferred) || tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
}

const tabInfo = (t) => ({ tabId: t.id, url: t.url, title: t.title, active: t.active, hidden: !t.active });

async function status() {
  const tabs = await entryTabs();
  return { version: VERSION, enabled: await enabled(), attached, tabs: tabs.map(tabInfo) };
}

async function attach() {
  if (!(await enabled())) throw new Error('PAUSED: 확장 프로그램에서 AI 조작이 꺼져 있습니다. 브라우저 오른쪽 위 Entry MCP 아이콘을 눌러 "AI 조작 허용"을 켜 달라고 사용자에게 요청하세요.');
  const tab = await pickTab();
  if (!tab) throw new Error('NO_TAB: 열려 있는 엔트리 작업 화면(https://playentry.org/ws/...) 탭이 없습니다.');
  if (attached === tab.id) return tabInfo(tab);
  if (attached !== null) await detach();
  await chrome.debugger.attach({ tabId: tab.id }, '1.3');
  attached = tab.id;
  await chrome.storage.session.set({ attached, preferred: tab.id });
  updateBadge();
  return tabInfo(tab);
}

async function detach() {
  const id = attached;
  attached = null;
  await chrome.storage.session.set({ attached: null });
  if (id !== null) {
    try {
      await chrome.debugger.detach({ tabId: id });
    } catch (e) {}
    broadcast({ type: 'detached', reason: 'released' });
  }
  updateBadge();
}

async function command(method, params) {
  if (!ALLOWED.has(method)) throw new Error('허용되지 않은 명령입니다: ' + method);
  if (attached === null) await attach();
  const tab = await chrome.tabs.get(attached).catch(() => null);
  if (!tab || !WS_RE.test(tab.url || '')) {
    await detach();
    throw new Error('NO_TAB: 엔트리 탭이 닫혔거나 엔트리 작업 화면이 아닌 페이지로 이동했습니다.');
  }
  return chrome.debugger.sendCommand({ tabId: attached }, method, params);
}

async function openWorkspace(url) {
  url = url || NEW_URL;
  if (!WS_RE.test(url)) throw new Error('엔트리 작업 화면 주소(https://playentry.org/ws/...)만 열 수 있습니다.');
  if (!(await enabled())) throw new Error('PAUSED: 확장 프로그램에서 AI 조작이 꺼져 있습니다.');
  const tab = await chrome.tabs.create({ url, active: true });
  try {
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (e) {}
  await chrome.storage.session.set({ preferred: tab.id });
  if (attached !== null && attached !== tab.id) await detach();
  // wait until the page has loaded
  await new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      clearTimeout(timer);
      resolve();
    };
    const onUpd = (id, info) => {
      if (id === tab.id && info.status === 'complete') done();
    };
    const timer = setTimeout(done, 30000);
    chrome.tabs.onUpdated.addListener(onUpd);
  });
  const t = await chrome.tabs.get(tab.id);
  return tabInfo(t);
}

async function focusTab() {
  const tab = attached !== null ? await chrome.tabs.get(attached).catch(() => null) : await pickTab();
  if (!tab) throw new Error('NO_TAB: 엔트리 탭이 없습니다.');
  await chrome.tabs.update(tab.id, { active: true });
  try {
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (e) {}
  return tabInfo(await chrome.tabs.get(tab.id));
}

chrome.debugger.onEvent.addListener((src, method, params) => {
  if (src.tabId === attached && FORWARD.has(method)) broadcast({ type: 'event', method, params });
});

chrome.debugger.onDetach.addListener(async (src, reason) => {
  if (src.tabId !== attached) return;
  attached = null;
  await chrome.storage.session.set({ attached: null });
  // the user pressed "취소" on Chrome's debugging bar: stop until they allow it again in the popup
  if (reason === 'canceled_by_user') await chrome.storage.local.set({ enabled: false });
  broadcast({ type: 'detached', reason });
  updateBadge();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (tabId === attached) {
    attached = null;
    await chrome.storage.session.set({ attached: null });
    broadcast({ type: 'detached', reason: 'tab_closed' });
    updateBadge();
  }
});

// a new Entry tab is a good moment to look for the MCP server
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status === 'complete' && WS_RE.test(tab.url || '')) connectAll();
});

// ------------------------------------------------------------------ badge + popup
async function updateBadge() {
  const on = await enabled();
  const n = openConns().length;
  const text = !on ? 'OFF' : !n ? '' : attached !== null ? 'ON' : '•';
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color: !on ? '#888888' : attached !== null ? '#16a34a' : '#2563eb' });
  } catch (e) {}
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // from content.js on an Entry tab: stay awake and look for the MCP server
  if (msg && msg.type === 'tick') {
    connectAll();
    reply(true);
    return false;
  }
  // everything else only from the extension's own pages (the popup; also when it is opened as a tab)
  if (sender.id !== chrome.runtime.id || !String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return false;
  (async () => {
    await restored;
    if (msg.type === 'popupStatus') {
      connectAll();
      const st = await status();
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return Object.assign(st, { servers: openConns().map((c) => c.port), activeTab: active && WS_RE.test(active.url || '') ? active.id : null });
    }
    if (msg.type === 'setEnabled') {
      await chrome.storage.local.set({ enabled: !!msg.enabled });
      if (!msg.enabled) await detach();
      updateBadge();
      return true;
    }
    if (msg.type === 'useTab') {
      await chrome.storage.session.set({ preferred: msg.tabId });
      if (attached !== null && attached !== msg.tabId) await detach();
      return true;
    }
    if (msg.type === 'openEntry') return openWorkspace(NEW_URL);
    return null;
  })().then(reply, (e) => reply({ error: String((e && e.message) || e) }));
  return true;
});

// ------------------------------------------------------------------ start
chrome.alarms.get('reconnect', (a) => {
  if (!a) chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'reconnect') connectAll();
});
chrome.runtime.onStartup.addListener(connectAll);
chrome.runtime.onInstalled.addListener(connectAll);
connectAll();
updateBadge();
