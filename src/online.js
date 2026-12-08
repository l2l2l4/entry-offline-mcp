// Online Entry (https://playentry.org/ws/...) through the "Entry MCP 연결" Chrome extension.
//
// The extension connects to a small WebSocket server here (127.0.0.1 only) and relays a fixed set of
// Chrome DevTools Protocol commands to one Entry workspace tab with chrome.debugger. OnlineCdpClient speaks
// that relay but otherwise behaves like the CDP client of the offline app, so bridge.js and the tools are shared.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const { CdpClient } = require('./cdp');

// fixed by the "key" in extension/manifest.json (the same id on every computer)
const EXTENSION_ID = 'ehagccgjcggfnglmhonfekeijfmcdkaf';
const EXTENSION_DIR = path.join(__dirname, '..', 'extension');
const EXTENSION_VERSION = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, 'manifest.json'), 'utf8')).version;
// the extension tries all of these, so several MCP servers (e.g. Claude and Codex) can each get one
const PORTS = [9334, 9335, 9336, 9337, 9338];

class ExtensionHub {
  constructor() {
    const extra = String(process.env.ENTRY_EXTENSION_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.allowed = [EXTENSION_ID].concat(extra).map((id) => 'chrome-extension://' + id);
    this.conns = new Set();
    this.pending = new Map();
    this.listeners = new Set();
    this.nextId = 1;
    this.port = null;
    this.startError = null;
    this.everConnected = false;
  }

  async start() {
    if (this.port || this._starting) return this._starting;
    this._starting = (async () => {
      for (const p of PORTS) {
        try {
          await this._listen(p);
          this.port = p;
          break;
        } catch (e) {
          if (e.code !== 'EADDRINUSE') this.startError = e.message;
        }
      }
      if (!this.port) this.startError = this.startError || `포트 ${PORTS[0]}~${PORTS[PORTS.length - 1]}가 모두 사용 중입니다 (entry MCP 서버가 이미 여러 개 실행 중일 수 있음).`;
      if (this.port && !this._pinger) {
        this._pinger = setInterval(() => this._all({ type: 'ping' }), 20000);
        this._pinger.unref();
      }
      return this.port;
    })();
    return this._starting;
  }

  _listen(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        // the extension's "is a server here?" probe (no data, just an answer)
        if (req.url === '/entry-mcp/ping') {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          return res.end();
        }
        res.writeHead(404);
        res.end();
      });
      const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 * 1024 });
      server.on('upgrade', (req, socket, head) => {
        // only the Entry MCP extension: a web page cannot fake its Origin, and it must be a loopback request
        const origin = String(req.headers.origin || '');
        if (!this.allowed.includes(origin) || req.url !== '/entry-mcp') {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => this._onConn(ws));
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        server.on('error', () => {});
        server.unref(); // never keeps the MCP process alive on its own
        this.server = server;
        resolve();
      });
    });
  }

  _onConn(ws) {
    const c = { ws, hello: null, since: Date.now() };
    try {
      ws._socket.unref();
    } catch (e) {}
    this.conns.add(c);
    this.everConnected = true;
    ws.on('message', (d) => this._onMessage(c, d));
    ws.on('error', () => {});
    ws.on('close', () => {
      this.conns.delete(c);
      for (const [id, p] of this.pending) {
        if (p.conn === c) {
          this.pending.delete(id);
          p.reject(new Error('Chrome 확장 프로그램과의 연결이 끊어졌습니다 (브라우저가 닫혔거나 확장이 다시 시작됨).'));
        }
      }
      this._emit({ type: 'closed' });
    });
  }

  _onMessage(c, data) {
    let m;
    try {
      m = JSON.parse(String(data));
    } catch (e) {
      return;
    }
    if (m.type === 'hello') {
      c.hello = m;
      this._emit({ type: 'connected', version: m.version });
      return;
    }
    if (m.type === 'pong') return;
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error !== undefined) p.reject(new Error(m.error));
      else p.resolve(m.result);
      return;
    }
    if (m.type === 'event' || m.type === 'detached') this._emit(m);
  }

  _emit(m) {
    for (const f of this.listeners) {
      try {
        f(m);
      } catch (e) {}
    }
  }

  onEvent(f) {
    this.listeners.add(f);
  }

  _all(msg) {
    for (const c of this.conns) {
      try {
        if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
      } catch (e) {}
    }
  }

  get connected() {
    return !!this.conn();
  }

  // newest live connection (a second Chrome profile with the extension would be a second connection)
  conn() {
    let best = null;
    for (const c of this.conns) if (c.ws.readyState === 1 && (!best || c.since > best.since)) best = c;
    return best;
  }

  get extensionVersion() {
    const c = this.conn();
    return c && c.hello ? c.hello.version : null;
  }

  request(msg, timeoutMs = 60000, label) {
    const c = this.conn();
    if (!c) return Promise.reject(new Error('Chrome 확장 프로그램(Entry MCP 연결)이 연결돼 있지 않습니다.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(label ? `CDP ${label} timeout` : `확장 프로그램 응답 시간 초과 (${msg.type})`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        conn: c,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      c.ws.send(JSON.stringify(Object.assign({ id }, msg)));
    });
  }

  async waitConnected(ms) {
    const t0 = Date.now();
    while (!this.connected && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 250));
    return this.connected;
  }
}

// a browser dialog (alert / confirm / "leave site?") freezes the page: every command would just wait
const dialogError = (d) =>
  new Error(`엔트리 탭에 브라우저 대화상자가 떠 있어 조작할 수 없습니다${d && d.message ? ` ("${String(d.message).slice(0, 80)}")` : ''}. 사용자에게 엔트리 탭의 대화상자를 확인하고 닫아 달라고 한 뒤 다시 시도하세요.`);
const UNRESPONSIVE =
  '엔트리 탭이 응답하지 않습니다. 탭에 브라우저 대화상자(예: "사이트에서 나가시겠습니까?")가 떠 있거나 페이지가 멈췄을 수 있으니, 사용자에게 엔트리 탭을 확인해 달라고 하세요.';

class OnlineCdpClient extends CdpClient {
  constructor(hub) {
    super(0);
    this.hub = hub;
    this.attached = false;
    this.tab = null;
    this.dialog = null;
    this.waiters = new Set();
    hub.onEvent((m) => {
      if (m.type === 'event') {
        if (m.method === 'Page.javascriptDialogOpening') {
          this.dialog = m.params || {};
          this._pushLog('warning', '[브라우저 대화상자: ' + (this.dialog.type || '') + ' ' + String(this.dialog.message || '').slice(0, 200) + ']');
          for (const rej of this.waiters) rej(dialogError(this.dialog));
        } else if (m.method === 'Page.javascriptDialogClosed') this.dialog = null;
        else this._onMessage({ data: JSON.stringify({ method: m.method, params: m.params }) });
      } else if (m.type === 'detached') {
        this.attached = false;
        this.dialog = null;
        this._pushLog('info', '[엔트리 탭 연결 해제: ' + m.reason + ']');
      } else if (m.type === 'closed' && !hub.connected) this.attached = false;
    });
  }

  get connected() {
    return this.attached && this.hub.connected;
  }

  async status() {
    return this.hub.request({ type: 'status' }, 5000);
  }

  async listTargets() {
    return (await this.status()).tabs;
  }

  // "can we reach an Entry tab?" (the offline client asks whether the debug port is open)
  async isPortOpen() {
    if (!this.hub.connected) return false;
    try {
      const s = await this.status();
      return !!(s.enabled && s.tabs.length);
    } catch (e) {
      return false;
    }
  }

  async connect() {
    if (this.connected) return;
    if (!this.hub.connected) throw new Error('CDP not connected');
    this.tab = await this.hub.request({ type: 'attach' }, 15000);
    this.attached = true;
    try {
      // Page first: if a dialog is already open, Page.enable reports it
      await this.send('Page.enable', {}, 8000);
      await this.send('Runtime.enable', {}, 8000);
    } catch (e) {
      this.attached = false;
      throw /timeout/.test(e.message) ? new Error(UNRESPONSIVE) : e;
    }
  }

  send(method, params = {}, timeoutMs = 60000) {
    if (!this.hub.connected) return Promise.reject(new Error('CDP not connected'));
    if (this.dialog && method !== 'Page.enable') return Promise.reject(dialogError(this.dialog));
    return new Promise((resolve, reject) => {
      this.waiters.add(reject);
      this.hub
        .request({ type: 'cdp', method, params }, timeoutMs, method)
        .then(resolve, reject)
        .finally(() => this.waiters.delete(reject));
    });
  }

  close() {
    this.attached = false;
  }
}

module.exports = { ExtensionHub, OnlineCdpClient, EXTENSION_ID, EXTENSION_DIR, EXTENSION_VERSION, PORTS };
