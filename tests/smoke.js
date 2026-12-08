// Cross-platform smoke test (runs in CI on macOS / Windows / Linux, no Entry app needed).
//  1) launcher: finds a fake Entry installation in the platform's layout and its app.asar
//  2) MCP server starts and answers tools/list; entry_status reports "not connected" without Entry
// Usage: node tests/smoke.js [command args...]   (default: node src/index.js)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const results = [];
// in GitHub Actions, failures are also written as annotations (visible on the public run page)
const annotate = (msg) => { if (process.env.GITHUB_ACTIONS) console.log('::error::' + String(msg).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A').slice(0, 1500)); };
const check = (name, fn) => Promise.resolve().then(fn).then(() => { results.push([name, true]); console.log('PASS', name); }, (e) => { results.push([name, false, e]); console.log('FAIL', name, '-', e.message); annotate(`FAIL ${name}: ${e.message}`); });

(async () => {
  console.log(`platform=${process.platform} arch=${process.arch} node=${process.version}`);

  await check('launcher finds a fake Entry install and its app.asar', () => {
    const L = require('../src/launcher');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-smoke-'));
    let exe;
    if (process.platform === 'darwin') {
      const app = path.join(root, 'Entry.app');
      fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
      fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
      fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'Entry'), '');
      fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'app.asar'), '');
      fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleExecutable</key><string>Entry</string></dict></plist>');
      exe = L.findEntryExe(process.platform, { ENTRY_PATH: app }, root);
      assert.ok(exe && exe.endsWith(path.join('Contents', 'MacOS', 'Entry')), 'exe from .app: ' + exe);
      assert.strictEqual(L.findEntryAsar(exe, {}), path.join(app, 'Contents', 'Resources', 'app.asar'));
    } else {
      const dir = path.join(root, 'entry');
      fs.mkdirSync(path.join(dir, 'resources'), { recursive: true });
      const name = process.platform === 'win32' ? 'Entry.exe' : 'entry';
      fs.writeFileSync(path.join(dir, name), '');
      fs.writeFileSync(path.join(dir, 'resources', 'app.asar'), '');
      exe = L.findEntryExe(process.platform, { ENTRY_PATH: dir }, root);
      assert.strictEqual(exe, path.join(dir, name));
      assert.strictEqual(L.findEntryAsar(exe, {}), path.join(dir, 'resources', 'app.asar'));
    }
    assert.strictEqual(L.findEntryAsar(exe, { ENTRY_ASAR: '/custom/app.asar' }), '/custom/app.asar');
    fs.rmSync(root, { recursive: true, force: true });
  });

  await check('process check works without Entry running', async () => {
    const L = require('../src/launcher');
    const running = await L.isEntryProcessRunning();
    assert.strictEqual(typeof running, 'boolean');
  });

  await check('.ent reader: finds missing / unused / non-mp3 files; prune moves only unused files', () => {
    const zlib = require('zlib');
    const { inspectEnt, pruneTemp } = require('../src/entfile');
    // minimal ustar writer
    const tarEntry = (name, data) => {
      const h = Buffer.alloc(512);
      h.write(name, 0, 100, 'utf8');
      h.write('0000644\0', 100);
      h.write('0000000\0', 108);
      h.write('0000000\0', 116);
      h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
      h.write('00000000000\0', 136);
      h.write('        ', 148);
      h.write('0', 156);
      h.write('ustar\0', 257);
      h.write('00', 263);
      let sum = 0;
      for (const b of h) sum += b;
      h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
      return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
    };
    const project = {
      objects: [{ name: 'o', sprite: { pictures: [{ name: 'p', fileurl: 'temp/aa/bb/image/pic.png' }], sounds: [{ name: 's', ext: '.wav', fileurl: 'temp/aa/bb/sound/snd.wav' }] } }],
      scenes: [{}],
      variables: [{ name: 'L', variableType: 'list' }, { name: 'v', variableType: 'variable' }],
      messages: [],
      functions: [],
    };
    const tar = Buffer.concat([tarEntry('temp/project.json', Buffer.from(JSON.stringify(project))), tarEntry('temp/aa/bb/image/pic.png', Buffer.from('png')), tarEntry('temp/aa/bb/image/old.png', Buffer.from('old')), Buffer.alloc(1024)]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-ent-'));
    const file = path.join(dir, 'x.ent');
    fs.writeFileSync(file, zlib.gzipSync(tar));
    const r = inspectEnt(file);
    assert.strictEqual(r.pictures, 1);
    assert.strictEqual(r.sounds, 1);
    assert.deepStrictEqual(r.missingFiles.map((m) => m.file), ['temp/aa/bb/sound/snd.wav']);
    assert.strictEqual(r.unusedFiles, 1);
    assert.strictEqual(r.nonMp3Sounds.length, 1);
    assert.deepStrictEqual(r.listNames, ['L']);
    // prune: temp/<xx>/<yy>/image/* not in keep → backup
    const temp = path.join(dir, 'temp');
    fs.mkdirSync(path.join(temp, 'aa', 'bb', 'image'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'aa', 'bb', 'image', 'pic.png'), 'a');
    fs.writeFileSync(path.join(temp, 'aa', 'bb', 'image', 'old.png'), 'b');
    fs.writeFileSync(path.join(temp, 'project.json'), '{}');
    const pr = pruneTemp(temp, ['pic'], path.join(dir, 'backup'));
    assert.strictEqual(pr.moved, 1);
    assert.ok(fs.existsSync(path.join(temp, 'aa', 'bb', 'image', 'pic.png')));
    assert.ok(!fs.existsSync(path.join(temp, 'aa', 'bb', 'image', 'old.png')));
    assert.ok(fs.existsSync(path.join(dir, 'backup', 'aa', 'bb', 'image', 'old.png')));
    assert.ok(fs.existsSync(path.join(temp, 'project.json')));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await check('python preprocessing: whole-condition parens, elif → else/if', () => {
    const vm = require('vm');
    const ctx = { window: {}, console };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'bridge.js'), 'utf8'), ctx);
    const M = ctx.window.__entryMcp;
    assert.strictEqual(M.wrapCondition('    if (a - b) >= 3:'), '    if ((a - b) >= 3):');
    assert.strictEqual(M.wrapCondition('while (u == 1) or (w == 0):'), 'while ((u == 1) or (w == 0)):');
    assert.strictEqual(M.wrapCondition('if ((a - b) >= 3):'), 'if ((a - b) >= 3):');
    assert.strictEqual(M.wrapCondition('if (s == "a:b"): # (x'), 'if (s == "a:b"): # (x');
    assert.strictEqual(M.wrapCondition('if a > (b):'), 'if a > (b):');
    const r = M.expandElif(['if a:', '    x()', 'elif (b % 2) == 1:', '    y()', 'else:', '    z()', 'w()']);
    assert.deepStrictEqual(Array.from(r.lines), ['if a:', '    x()', 'else:', '    if (b % 2) == 1:', '        y()', '    else:', '        z()', 'w()']);
    assert.deepStrictEqual(Array.from(r.map), [0, 1, 2, 2, 3, 4, 5, 6]);
  });

  await check('online: extension manifest matches the server (version, fixed id) and the hub only accepts that extension', async () => {
    const crypto = require('crypto');
    const WS = require('ws');
    const on = require('../src/online');
    const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'extension', 'manifest.json'), 'utf8'));
    assert.strictEqual(man.version, require('../package.json').version, 'extension version = package version');
    const h = crypto.createHash('sha256').update(Buffer.from(man.key, 'base64')).digest('hex').slice(0, 32);
    const id = [...h].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
    assert.strictEqual(id, on.EXTENSION_ID, 'id from manifest key');
    for (const f of [man.background.service_worker, man.action.default_popup, ...man.content_scripts.flatMap((c) => c.js)]) assert.ok(fs.existsSync(path.join(__dirname, '..', 'extension', f)), 'missing ' + f);
    // the page helpers for browser agents: loaded in the page itself, generated from src/bridge.js
    assert.ok(man.content_scripts.some((c) => c.world === 'MAIN' && c.js.includes('entry-helper.js')), 'entry-helper.js runs in the page (world MAIN)');
    const sx = require('../scripts/sync-extension');
    assert.strictEqual(fs.readFileSync(sx.OUT, 'utf8'), sx.render(), 'extension/entry-helper.js is out of date: run node scripts/sync-extension.js');
    const hub = new on.ExtensionHub();
    const port = await hub.start();
    assert.ok(port, 'hub port: ' + hub.startError);
    try {
      const ping = await fetch(`http://127.0.0.1:${port}/entry-mcp/ping`);
      assert.strictEqual(ping.status, 204);
      const tryOrigin = (origin) => new Promise((resolve) => {
        const w = new WS(`ws://127.0.0.1:${port}/entry-mcp`, { origin });
        w.on('open', () => { w.close(); resolve('open'); });
        w.on('unexpected-response', (req, res) => resolve(String(res.statusCode)));
        w.on('error', () => resolve('error'));
      });
      assert.strictEqual(await tryOrigin('https://playentry.org'), '403', 'a web page is refused');
      assert.strictEqual(await tryOrigin('chrome-extension://' + 'a'.repeat(32)), '403', 'another extension is refused');
      assert.strictEqual(await tryOrigin('chrome-extension://' + on.EXTENSION_ID), 'open', 'the Entry MCP extension is accepted');
    } finally {
      hub.server.close();
      for (const c of hub.conns) c.ws.terminate();
    }
  });

  await check('Claude skills (plugin/skills): valid front matter, name = folder, mention only real helper functions / tools, zip with the folder on top', () => {
    const root = path.join(__dirname, '..', 'plugin', 'skills');
    const names = fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, 'SKILL.md')));
    assert.ok(names.includes('entry-online') && names.includes('entry-coding'), 'skills found: ' + names);
    const bridge = fs.readFileSync(path.join(__dirname, '..', 'src', 'bridge.js'), 'utf8');
    const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
    const popup = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup.js'), 'utf8');
    for (const dirName of names) {
      const md = fs.readFileSync(path.join(root, dirName, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
      assert.ok(fm, dirName + ': SKILL.md starts with --- front matter ---');
      const name = (/^name:\s*(.+)$/m.exec(fm[1]) || [])[1];
      const desc = (/^description:\s*(.+)$/m.exec(fm[1]) || [])[1] || '';
      assert.strictEqual(name, dirName, 'skill name equals its folder name');
      assert.ok(/^[a-z0-9-]{1,64}$/.test(name), name + ': lowercase letters, digits, hyphens, max 64');
      assert.ok(desc.length > 0 && desc.length <= 1024 && !/[<>]/.test(desc), name + ': description 1..1024 chars, no angle brackets');
      // every entry_* tool the skill names must exist in the server
      for (const [, tool] of md.matchAll(/\b(entry_[a-z_]+)\b/g)) assert.ok(server.includes(`'${tool}'`), `${name} mentions ${tool}, which the server does not register`);
      const z = require('../scripts/build-skill').zip([{ name: name + '/', dir: true }, { name: name + '/SKILL.md', data: Buffer.from(md) }]);
      assert.strictEqual(z.readUInt32LE(0), 0x04034b50, 'zip local header');
      assert.ok(z.includes(Buffer.from(name + '/SKILL.md')), 'zip holds <name>/SKILL.md');
    }
    // the online skill and the popup's start sentence may only name helper functions that exist
    const online = fs.readFileSync(path.join(root, 'entry-online', 'SKILL.md'), 'utf8');
    const used = new Set([...(online + popup).matchAll(/(?:`|__entryMcp\.)([a-zA-Z]+)\(/g)].map((m) => m[1]));
    assert.ok(used.has('help') && used.size >= 8, 'found the helper calls: ' + [...used]);
    for (const fn of used) assert.ok(bridge.includes(`M.${fn} = `), `skill/popup mention __entryMcp.${fn}() but bridge.js has no M.${fn}`);
  });

  await check('plugin: marketplace → ./plugin, versions match package.json, MCP server starts through launch.js', () => {
    const ROOT = path.join(__dirname, '..');
    const pkg = require('../package.json');
    const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
    const plug = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
    const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.mcp.json'), 'utf8'));
    assert.ok(market.name && market.owner && market.owner.name, 'marketplace name + owner.name');
    const entry = market.plugins.find((p) => p.name === plug.name);
    assert.ok(entry, 'marketplace lists the plugin by its manifest name');
    assert.strictEqual(entry.source, './plugin');
    assert.strictEqual(plug.version, pkg.version, 'plugin.json version = package.json version (bump both)');
    assert.strictEqual(entry.version, pkg.version, 'marketplace plugin version = package.json version');
    assert.ok(/^[a-z0-9][a-z0-9-]*$/.test(plug.name) && !/^(claude|anthropic|anthropics|cc-plugin)-/.test(plug.name), 'plugin name: kebab-case, not reserved');
    const srv = mcp.mcpServers && mcp.mcpServers.entry;
    assert.ok(srv && srv.command === 'node' && srv.args[0] === '${CLAUDE_PLUGIN_ROOT}/launch.js', '.mcp.json runs node launch.js');
    assert.ok(fs.existsSync(path.join(ROOT, 'plugin', 'launch.js')), 'plugin/launch.js exists');
    // launch.js must point npx at this release's tag
    const launch = fs.readFileSync(path.join(ROOT, 'plugin', 'launch.js'), 'utf8');
    assert.ok(launch.includes('refs/tags/v${version}') && launch.includes("require('./.claude-plugin/plugin.json')"), 'launch.js uses the plugin version tag');
  });

  await check('mp3 converter lookup does not crash', () => {
    const a = require('../src/audio');
    const ff = a.findFfmpeg();
    assert.ok(ff === null || typeof ff === 'string');
    assert.ok(a.isMp3('x.MP3') && !a.isMp3('x.wav'));
    console.log('     ffmpeg:', ff || '(none)');
  });

  const [cmd, ...args] = process.argv.length > 2 ? process.argv.slice(2) : ['node', path.join(__dirname, '..', 'src', 'index.js')];
  let client;
  await check(`MCP server starts (${cmd} ${args.join(' ').slice(0, 80)})`, async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-home-'));
    const transport = new StdioClientTransport({ command: cmd, args, env: Object.assign({}, process.env, { ENTRY_MCP_HOME: home, ENTRY_PATH: path.join(home, 'no-entry'), ENTRY_DEBUG_PORT: '59333' /* an unused port: never attach to a real Entry */ }), stderr: 'pipe' });
    client = new Client({ name: 'smoke', version: '1' });
    let serverErr = '';
    if (transport.stderr) transport.stderr.on('data', (d) => { serverErr += d; });
    const t0 = Date.now();
    try {
      // first run of "npx github:..." has to clone and install: allow up to 4 minutes
      await client.connect(transport, { timeout: 240000 });
    } catch (e) {
      throw new Error(`${e.message} after ${Math.round((Date.now() - t0) / 1000)}s; server stderr: ${serverErr.slice(-800) || '(none)'}`);
    }
    console.log(`     connected in ${Math.round((Date.now() - t0) / 1000)}s`);
    // diagnostics: if the server process dies right after the handshake, say why
    const proc = transport._process;
    if (proc) {
      proc.on('exit', (code, sig) => {
        const msg = `server process exited: code=${code} signal=${sig} after ${Math.round((Date.now() - t0) / 1000)}s total; stderr: ${serverErr.slice(-1000) || '(none)'}`;
        console.log('     ' + msg);
        annotate(msg);
      });
    }
    await new Promise((r) => setTimeout(r, 1500)); // give a crash a moment to show up
  });

  if (client) {
    await check('tools/list returns the Entry tools', async () => {
      const l = await client.listTools();
      assert.ok(l.tools.length >= 20, 'tool count ' + l.tools.length);
      for (const n of ['entry_launch', 'entry_status', 'entry_set_script', 'entry_find_usage']) assert.ok(l.tools.some((t) => t.name === n), 'missing ' + n);
      console.log('     tools:', l.tools.length);
    });
    await check('entry_status without Entry says not connected (no crash)', async () => {
      const r = await client.callTool({ name: 'entry_status', arguments: {} });
      const text = r.content[0].text;
      assert.ok(/"connected":\s*false/.test(text), text.slice(0, 200));
    });
    await check('entry_guide is served', async () => {
      const r = await client.callTool({ name: 'entry_guide', arguments: {} });
      assert.ok(r.content[0].text.length > 5000);
    });
    await check('style guide is served (entry_guide topic=style, human_style prompt)', async () => {
      const r = await client.callTool({ name: 'entry_guide', arguments: { topic: 'style' } });
      assert.ok(r.content[0].text.startsWith('# 사람처럼 만들기'));
      const p = await client.getPrompt({ name: 'human_style', arguments: { request: 'test' } });
      assert.ok(p.messages[0].content.text.includes('# 사람처럼 만들기'));
    });
    try { await client.close(); } catch (e) {}
  }

  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
