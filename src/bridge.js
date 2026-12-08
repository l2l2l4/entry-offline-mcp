/* eslint-disable */
// This file is injected into the Entry renderer (main.html) via CDP Runtime.evaluate.
// It defines window.__entryMcp, a helper layer on top of the Entry (entryjs) runtime.
// It must be plain browser JS (no require / import).
(function () {
  const VERSION = 48;
  if (window.__entryMcp && window.__entryMcp.VERSION === VERSION) return;

  const M = { VERSION };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const NO_INPUT = new Set(['Indicator', 'Text', 'LineBreak']);
  const LITERAL_TYPES = new Set(['number', 'text', 'angle']);
  M.logs = M.logs || [];

  function fail(msg, extra) {
    const e = new Error(msg);
    if (extra) e.extra = extra;
    throw e;
  }
  M.fail = fail;

  // ---------------------------------------------------------------- toast hook
  (function hookToasts() {
    try {
      if (!Entry.toast || Entry.toast.__mcpHooked) return;
      ['alert', 'warning', 'success'].forEach((k) => {
        const orig = Entry.toast[k];
        if (typeof orig !== 'function') return;
        Entry.toast[k] = function (title, message) {
          // the hook outlives a bridge re-inject: write to the current helper's log
          const L = (window.__entryMcp && window.__entryMcp.logs) || M.logs;
          L.push({ t: Date.now(), level: 'toast-' + k, text: String(title || '') + ' | ' + String(message || '') });
          if (L.length > 300) L.splice(0, L.length - 300);
          return orig.apply(this, arguments);
        };
      });
      Entry.toast.__mcpHooked = true;
    } catch (e) {}
  })();

  // ---------------------------------------------------------------- workspace component (React)
  M.ws = function () {
    if (M._ws && M._ws.loadProject) return M._ws;
    const root = document.getElementById('__next');
    if (!root) return null;
    const key = Object.keys(root).find((k) => k.startsWith('__reactContainer') || k.startsWith('_reactRootContainer'));
    let fiber = root[key];
    if (fiber && fiber._internalRoot) fiber = fiber._internalRoot.current;
    const stack = [fiber];
    let n = 0;
    while (stack.length && n < 100000) {
      const f = stack.pop();
      n++;
      if (!f) continue;
      const s = f.stateNode;
      if (s && typeof s === 'object' && !(s instanceof Node) && typeof s.loadProject === 'function' && typeof s.handleProgramLanguageModeChanged === 'function') {
        M._ws = s;
        return s;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    return null;
  };

  // online Entry (https://playentry.org/ws/...) instead of the offline app: no ipcInvoke (files), no offline
  // workspace component; the page's own React UI owns the title and saving.
  M.isOnline = function () {
    return typeof window.ipcInvoke !== 'function' && /^https?:$/.test(location.protocol);
  };
  M.needOffline = function (what) {
    if (M.isOnline()) fail(`온라인 엔트리에서는 ${what}을(를) 지원하지 않습니다.`);
  };

  M.isReady = function () {
    return !!(window.Entry && Entry.container && Entry.playground && Entry.engine && Entry.stage && Entry.variableContainer && Entry.scene && (M.isOnline() ? Entry.getMainWS && Entry.getMainWS() : M.ws()));
  };

  // online: the project title input (found by its React "titleChanged" handler)
  function onlineTitleInput() {
    for (const inp of document.querySelectorAll('input')) {
      const fk = Object.keys(inp).find((k) => k.startsWith('__reactFiber'));
      let f = fk && inp[fk];
      for (let i = 0; i < 8 && f; i++, f = f.return) if (f.memoizedProps && typeof f.memoizedProps.titleChanged === 'function') return inp;
    }
    return null;
  }
  M.projectName = function () {
    if (M.isOnline()) {
      const t = onlineTitleInput();
      return t ? t.value : undefined;
    }
    const ws = M.ws();
    return ws && ws._getProjectName ? ws._getProjectName() : undefined;
  };

  // A modal dialog (e.g. 작품 복구) blocking the UI.
  M.findModal = function () {
    // offline: 확인 / 취소, online (e.g. 작품 복구): 예 / 아니요
    const btns = [...document.querySelectorAll('button, a, span, div')].filter((e) => e.children.length === 0 && /^(확인|취소|예|아니요)$/.test((e.innerText || '').trim()) && e.offsetParent !== null);
    if (!btns.length) return null;
    let box = btns[0];
    for (let i = 0; i < 6 && box.parentElement; i++) box = box.parentElement;
    return { text: (box.innerText || '').trim().slice(0, 300), buttons: btns.map((b) => b.innerText.trim()) };
  };
  // Close an Entry alert popup (only a single 확인 button) and return its message.
  M.dismissAlert = function () {
    const boxes = [...document.querySelectorAll('.entry-modal-box, .entry-modal-alert')].filter((e) => e.offsetParent !== null);
    if (!boxes.length) return null;
    const box = boxes[0];
    const btn = [...box.querySelectorAll('*')].find((e) => e.children.length === 0 && (e.innerText || '').trim() === '확인');
    const msg = (box.innerText || '').split(/\n/).map((x) => x.trim()).filter((x) => x && x !== '확인' && x !== '알림').join(' ');
    if (btn) btn.click();
    return msg.slice(0, 300);
  };
  M.clickModal = function (label) {
    const b = [...document.querySelectorAll('button, a, span, div')].find((e) => e.children.length === 0 && (e.innerText || '').trim() === label && e.offsetParent !== null);
    if (!b) return false;
    b.click();
    return true;
  };
  // First-run dialog "엔트리 만들기 환경을 선택해 주세요" (기본형 / 교과형 + 확인): pick one inside that dialog, then confirm.
  M.chooseEnvironment = async function (label) {
    const visibleLeaves = (root, text) => [...root.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.innerText || '').trim() === text && e.offsetParent !== null);
    const oks = visibleLeaves(document, '확인');
    if (!oks.length) return false;
    let box = oks[oks.length - 1];
    for (let i = 0; i < 10 && box.parentElement; i++) {
      box = box.parentElement;
      if ((box.innerText || '').includes('환경을 선택')) break;
    }
    if ((box.innerText || '').includes('환경을 선택')) {
      // the option card may be the leaf itself or its parent: click the label, then its ancestors' own click targets
      const opts = visibleLeaves(box, label);
      if (opts.length) {
        opts[0].click();
        if (opts[0].parentElement) opts[0].parentElement.click();
        await sleep(300);
      }
    }
    const ok = visibleLeaves(box, '확인')[0] || oks[oks.length - 1];
    ok.click();
    return true;
  };

  // ---------------------------------------------------------------- lookups
  const vc = () => Entry.variableContainer;
  const allObjects = () => Entry.container.getAllObjects();
  const scenes = () => Entry.scene.getScenes();

  M.findObject = function (ref, opt) {
    if (ref && typeof ref === 'object' && ref.id && ref.entity) return ref;
    const objs = allObjects();
    if (ref === undefined || ref === null || ref === '') {
      const cur = Entry.playground.object;
      if (cur) return cur;
      fail('object를 지정하세요.');
    }
    let o = objs.find((x) => x.id === ref) || objs.find((x) => x.name === ref) || objs.find((x) => String(x.name).toLowerCase() === String(ref).toLowerCase());
    if (!o && !(opt && opt.optional)) fail(`오브젝트 "${ref}"를 찾을 수 없습니다. 존재하는 오브젝트: ${objs.map((x) => x.name + '(' + x.id + ')').join(', ')}`);
    return o;
  };
  M.findScene = function (ref, opt) {
    const s = scenes();
    if (ref === undefined || ref === null || ref === '') return Entry.scene.selectedScene;
    const r = s.find((x) => x.id === ref) || s.find((x) => x.name === ref) || (typeof ref === 'number' ? s[ref] : null);
    if (!r && !(opt && opt.optional)) fail(`장면 "${ref}"를 찾을 수 없습니다. 존재하는 장면: ${s.map((x) => x.name + '(' + x.id + ')').join(', ')}`);
    return r;
  };
  // Picture/sound work on an object of another scene fails inside Entry ("reading 'style'" in
  // updateThumbnailView): its list views are only built for the selected scene. Switch to the object's scene
  // first; the returned function switches back.
  async function enterObject(o) {
    const prevScene = Entry.scene.selectedScene;
    const prevObj = Entry.playground.object;
    let switched = false;
    if (o.scene && prevScene && prevScene !== o.scene) {
      Entry.scene.selectScene(o.scene);
      switched = true;
      await sleep(120);
    }
    if (Entry.playground.object !== o) {
      Entry.container.selectObject(o.id);
      await sleep(60);
    }
    return async function restore() {
      if (!switched) return;
      try {
        Entry.scene.selectScene(prevScene);
        await sleep(80);
        if (prevObj && prevObj.scene === prevScene) Entry.container.selectObject(prevObj.id);
      } catch (e) {}
    };
  }
  M.enterObject = enterObject;
  const assetNames = (o) => ({ pictures: (o.pictures || []).map((p) => p.name), sounds: (o.sounds || []).map((s) => s.name) });
  // run an asset operation in the object's scene; on failure report what the object really has now
  async function withObject(o, what, fn) {
    const restore = await enterObject(o);
    try {
      return await fn();
    } catch (e) {
      const now = assetNames(o);
      fail(`${what} 실패: ${e.message}\n지금 "${o.name}"의 모양: ${now.pictures.join(', ') || '(없음)'} / 소리: ${now.sounds.join(', ') || '(없음)'} — 일부는 이미 들어갔을 수 있으니 목록을 보고 다시 시도하세요.`);
    } finally {
      await restore();
    }
  }
  function findVariable(ref, kind, obj) {
    const list = kind === 'list' ? vc().lists_ : vc().variables_;
    let cands = list.filter((v) => v.id_ === ref);
    if (!cands.length) cands = list.filter((v) => v.name_ === ref);
    if (cands.length > 1 && obj) {
      const local = cands.find((v) => v.object_ === obj.id);
      if (local) return local;
      const global = cands.find((v) => !v.object_);
      if (global) return global;
    }
    return cands[0];
  }
  M.findVariable = findVariable;
  function findMessage(ref) {
    return vc().messages_.find((m) => m.id === ref) || vc().messages_.find((m) => m.name === ref);
  }
  function funcName(func) {
    try {
      const c = func.content;
      const def = c.getEventMap ? c.getEventMap('funcDef')[0] : null;
      if (def) {
        const label = def.params[0];
        if (label && label.params) return String(label.params[0]);
      }
    } catch (e) {}
    try {
      return Entry.block['func_' + func.id].template.split('%')[0].trim();
    } catch (e) {}
    return func.id;
  }
  M.funcName = funcName;
  function funcLabelChain(func) {
    // returns [{kind:'label'|'string'|'boolean', value|paramType}] from function definition
    const out = [];
    try {
      const def = func.content.getEventMap('funcDef')[0];
      let cur = def.params[0];
      while (cur) {
        if (cur.type === 'function_field_label') out.push({ kind: 'label', value: cur.params[0] });
        else if (cur.type === 'function_field_string') out.push({ kind: 'string', paramType: cur.params[0] && cur.params[0].type });
        else if (cur.type === 'function_field_boolean') out.push({ kind: 'boolean', paramType: cur.params[0] && cur.params[0].type });
        cur = cur.params[1];
      }
    } catch (e) {}
    return out;
  }
  function findFunction(ref) {
    const fs = vc().functions_;
    if (fs[ref]) return fs[ref];
    if (typeof ref === 'string' && ref.startsWith('func_') && fs[ref.slice(5)]) return fs[ref.slice(5)];
    return Object.values(fs).find((f) => funcName(f) === ref);
  }
  M.findFunction = findFunction;

  // ---------------------------------------------------------------- keyboard map
  const KEY_ALIASES = {
    space: 32, spacebar: 32, ' ': 32, '스페이스': 32, enter: 13, return: 13, '엔터': 13, tab: 9, shift: 16, ctrl: 17, control: 17, alt: 18, esc: 27, escape: 27,
    left: 37, arrowleft: 37, '왼쪽 화살표': 37, '왼쪽': 37, up: 38, arrowup: 38, '위쪽 화살표': 38, '위쪽': 38, right: 39, arrowright: 39, '오른쪽 화살표': 39, '오른쪽': 39,
    down: 40, arrowdown: 40, '아래쪽 화살표': 40, '아래쪽': 40, backspace: 8,
    ';': 186, '=': 187, ',': 188, '-': 189, '.': 190, '/': 191, '~': 192, '`': 192, '[': 219, '\\': 220, ']': 221, "'": 222,
  };
  M.keyCode = function (k) {
    if (k === null || k === undefined) return k;
    if (typeof k === 'number') return String(k);
    const s = String(k);
    if (/^\d{2,3}$/.test(s)) return s; // already a key code (two/three digits)
    const low = s.toLowerCase();
    if (KEY_ALIASES[low] !== undefined) return String(KEY_ALIASES[low]);
    if (KEY_ALIASES[s] !== undefined) return String(KEY_ALIASES[s]);
    if (/^[a-z]$/i.test(s)) return String(s.toUpperCase().charCodeAt(0));
    if (/^[0-9]$/.test(s)) return String(48 + Number(s));
    return s;
  };

  // ---------------------------------------------------------------- normalization (compact -> entry JSON)
  function hash() {
    return markedId(); // invisible watermark id (see "generative-AI watermark" below)
  }
  function cloneDefault(p) {
    if (p === null || p === undefined) return null;
    if (typeof p !== 'object') return p;
    const c = JSON.parse(JSON.stringify(p));
    (function strip(b) {
      if (!b || typeof b !== 'object') return;
      if (b.type) b.id = hash();
      (b.params || []).forEach(strip);
      (b.statements || []).forEach((s) => (s || []).forEach(strip));
    })(c);
    return c;
  }
  function resolveDynamic(menuName, value, ctx, blockType) {
    if (value === null || value === undefined) return value;
    const v = String(value);
    const objCtx = ctx.object;
    const m = typeof menuName === 'string' ? menuName : '';
    if (blockType === 'set_func_variable' || blockType === 'get_func_variable') {
      const fl = ctx.func && ctx.func.localVariables;
      if (fl) {
        const lv = fl.find((x) => x.id === v) || fl.find((x) => x.name === v);
        if (lv) return lv.id;
      }
      return v;
    }
    if (m === 'variables' || m === 'variablesWithSystem' || m === 'variablesWithoutSystem') {
      const x = findVariable(v, 'variable', objCtx);
      if (x) return x.id_;
      if (ctx.strict) ctx.warnings.push(`변수 "${v}"가 없습니다. (먼저 entry_data로 생성하세요)`);
      return v;
    }
    if (m === 'lists') {
      const x = findVariable(v, 'list', objCtx);
      if (x) return x.id_;
      if (ctx.strict) ctx.warnings.push(`리스트 "${v}"가 없습니다.`);
      return v;
    }
    if (m === 'messages') {
      const x = findMessage(v);
      if (x) return x.id;
      if (ctx.autoCreateMessages) {
        const msg = { id: hash(), name: v };
        vc().appendMessages([msg]);
        ctx.created.push('신호:' + v);
        return msg.id;
      }
      ctx.warnings.push(`신호 "${v}"가 없습니다.`);
      return v;
    }
    if (m === 'scenes') {
      const x = M.findScene(v, { optional: true });
      return x ? x.id : v;
    }
    if (m === 'pictures') {
      if (objCtx) {
        const p = objCtx.pictures.find((p) => p.id === v) || objCtx.pictures.find((p) => p.name === v);
        if (p) return p.id;
        ctx.warnings.push(`오브젝트 "${objCtx.name}"에 모양 "${v}"가 없습니다. 있는 모양: ${objCtx.pictures.map((p) => p.name).join(', ')}`);
      }
      return v;
    }
    if (m === 'sounds') {
      if (objCtx) {
        const s = objCtx.sounds.find((p) => p.id === v) || objCtx.sounds.find((p) => p.name === v);
        if (s) return s.id;
        ctx.warnings.push(`오브젝트 "${objCtx.name}"에 소리 "${v}"가 없습니다.`);
      }
      return v;
    }
    if (/sprite|collision|clone|object|textBox/i.test(m)) {
      const special = { mouse: 'mouse', 'mouse_pointer': 'mouse', '마우스포인터': 'mouse', self: 'self', '자신': 'self', wall: 'wall', '벽': 'wall', wall_up: 'wall_up', wall_down: 'wall_down', wall_left: 'wall_left', wall_right: 'wall_right' };
      if (special[v] !== undefined) {
        return special[v];
      }
      const o = M.findObject(v, { optional: true });
      if (o) return o.id;
      return v;
    }
    if (m === 'tables' || m === 'tableFields') return v;
    return v;
  }
  function resolveStaticDropdown(options, value) {
    if (!Array.isArray(options) || value === null || value === undefined) return value;
    const v = String(value);
    if (options.some((o) => Array.isArray(o) && String(o[1]) === v)) return value;
    const byLabel = options.find((o) => Array.isArray(o) && String(o[0]) === v);
    if (byLabel) return byLabel[1];
    const ci = options.find((o) => Array.isArray(o) && String(o[1]).toLowerCase() === v.toLowerCase());
    if (ci) return ci[1];
    return value;
  }

  function literalBlock(v, defParam, accept) {
    if (accept === 'boolean' || (defParam && (defParam.type === 'True' || defParam.type === 'False'))) {
      if (v === true || v === 'true' || v === 'True' || v === '참') return { id: hash(), type: 'True', params: [] };
      if (v === false || v === 'false' || v === 'False' || v === '거짓') return { id: hash(), type: 'False', params: [] };
    }
    const dt = defParam && defParam.type;
    const isNum = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
    if (dt === 'number' || dt === 'angle') {
      return { id: hash(), type: isNum ? dt : 'text', params: [isNum ? String(v) : String(v)] };
    }
    if (dt && !LITERAL_TYPES.has(dt) && Entry.block[dt]) {
      // e.g. get_pictures / get_sounds / text-like dropdown reporter blocks with one input
      const s = Entry.block[dt];
      const inputs = (s.params || []).map((p, i) => ({ p, i })).filter((x) => !NO_INPUT.has(x.p.type));
      if (inputs.length === 1 && inputs[0].p.type !== 'Block') {
        return { type: dt, params: [v] }; // will be normalized by caller
      }
    }
    return { id: hash(), type: isNum && dt !== 'text' ? 'number' : 'text', params: [String(v)] };
  }

  M.normalizeBlock = function normalizeBlock(input, ctx) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'string') input = { type: input };
    if (Array.isArray(input)) fail('블록 자리에 배열이 왔습니다: ' + JSON.stringify(input).slice(0, 200));
    let b = Object.assign({}, input);

    // sugar: function call / function parameter / local variables
    if (b.type === 'call' || b.type === 'function' || b.type === 'call_function') {
      const fname = b.function || b.name;
      const f = findFunction(fname);
      if (!f) fail(`함수 "${fname}"가 없습니다. 먼저 entry_define_function으로 정의하세요.`);
      b = { type: 'func_' + f.id, params: b.params || b.args || [] };
    }
    if (b.type === 'param') {
      const pname = b.name || b.param;
      const pm = ctx.funcParams && ctx.funcParams[pname];
      if (!pm) fail(`함수 매개변수 "${pname}"는 함수 정의(entry_define_function) 본문 안에서만 쓸 수 있습니다.`);
      return { id: hash(), type: pm, params: [] };
    }
    if (b.type === 'local_get' || b.type === 'local_set') {
      const lv = ctx.func && ctx.func.localVariables && ctx.func.localVariables.find((x) => x.name === b.name || x.id === b.name);
      if (!lv) fail(`지역변수 "${b.name}"가 없습니다 (함수 정의에서 local_variables로 선언).`);
      if (b.type === 'local_get') b = { type: 'get_func_variable', params: [lv.id] };
      else b = { type: 'set_func_variable', params: [lv.id, b.value !== undefined ? b.value : (b.params || [])[0]] };
    }

    const schema = Entry.block[b.type];
    if (!schema) {
      const near = Object.keys(Entry.block).filter((k) => k.includes(String(b.type).slice(0, 6))).slice(0, 8);
      fail(`알 수 없는 블록 type "${b.type}". 비슷한 블록: ${near.join(', ')} (entry_block_reference로 검색)`);
    }
    const sp = schema.params || [];
    const defParams = (schema.def && schema.def.params) || [];
    const inputIdx = sp.map((p, i) => i).filter((i) => !NO_INPUT.has(sp[i].type));

    // collect params: array (positional, either full or input-only) or object keyed by paramsKeyMap
    let given = b.params !== undefined ? b.params : b.args;
    let full = new Array(sp.length).fill(undefined);
    if (given && !Array.isArray(given) && typeof given === 'object') {
      const map = schema.paramsKeyMap || {};
      Object.keys(given).forEach((k) => {
        if (map[k] !== undefined) full[map[k]] = given[k];
        else fail(`블록 ${b.type}: 알 수 없는 인자 키 "${k}" (가능: ${Object.keys(map).join(', ')})`);
      });
    } else if (Array.isArray(given)) {
      if (given.length <= inputIdx.length && !(given.length === sp.length && sp.length === inputIdx.length)) given.forEach((v, j) => (full[inputIdx[j]] = v));
      else if (given.length <= sp.length) given.forEach((v, j) => (full[j] = v)); // positional incl. indicator slots
      else fail(`블록 ${b.type}: 인자가 너무 많습니다 (${given.length}개, 입력 가능 ${inputIdx.length}개)`);
    }

    const out = { id: hash(), type: b.type, params: [], statements: [] };
    for (let i = 0; i < sp.length; i++) {
      const ps = sp[i];
      let v = full[i];
      if (NO_INPUT.has(ps.type)) {
        out.params.push(null);
        continue;
      }
      if (v === undefined) {
        out.params.push(cloneDefault(defParams[i] !== undefined ? defParams[i] : ps.value !== undefined ? ps.value : null));
        continue;
      }
      if (ps.type === 'Block' || ps.type === 'Output') {
        if (v === null) out.params.push(null);
        else if (typeof v === 'object' && !Array.isArray(v)) out.params.push(normalizeBlock(v, ctx));
        else {
          const lit = literalBlock(v, defParams[i], ps.accept);
          out.params.push(lit.id ? lit : normalizeBlock(lit, ctx));
        }
        continue;
      }
      if (ps.type === 'Keyboard') {
        out.params.push(M.keyCode(v));
        continue;
      }
      if (ps.type === 'DropdownDynamic' || ps.type === 'DropdownExtra') {
        out.params.push(resolveDynamic(ps.menuName, v, ctx, b.type));
        continue;
      }
      if (ps.type === 'Dropdown') {
        out.params.push(resolveStaticDropdown(ps.options, v));
        continue;
      }
      if (ps.type === 'Color') {
        out.params.push(String(v));
        continue;
      }
      if (ps.type === 'Angle') {
        out.params.push(String(v));
        continue;
      }
      out.params.push(v);
    }

    // statements
    const nStat = (schema.statements || []).length;
    let st = b.statements;
    if (st === undefined && (b.do || b.then || b.else || b.body)) st = [b.do || b.then || b.body || [], b.else || []];
    if (st && st.length && !Array.isArray(st[0])) st = [st];
    st = st || [];
    for (let i = 0; i < nStat; i++) {
      const arr = st[i] || [];
      out.statements.push(arr.map((x) => normalizeBlock(x, ctx)).filter(Boolean));
    }
    if (st.length > nStat && st.slice(nStat).some((a) => a && a.length)) fail(`블록 ${b.type}는 statements를 ${nStat}개까지만 가집니다.`);
    if (b.x !== undefined) out.x = b.x;
    if (b.y !== undefined) out.y = b.y;
    ctx.count++;
    return out;
  };

  M.normalizeThreads = function (threads, ctx) {
    if (!Array.isArray(threads)) fail('script는 스레드 배열이어야 합니다: [[블록, 블록...], [블록...]]');
    if (threads.length && !Array.isArray(threads[0])) threads = [threads];
    return threads.map((t) => t.map((b) => M.normalizeBlock(b, ctx)).filter(Boolean)).filter((t) => t.length);
  };

  // ---------------------------------------------------------------- compact output (entry JSON -> compact)
  function blockName(b) {
    return b && b.type;
  }
  M.compactBlock = function compactBlock(b, ctx) {
    if (!b) return null;
    if (b.toJSON && !(b.type && Array.isArray(b.params) && !b.data)) b = b.toJSON();
    const schema = Entry.block[b.type];
    if (!schema) return { type: b.type, params: b.params };
    if (LITERAL_TYPES.has(b.type)) return b.params[0];
    if (b.type === 'True') return true;
    if (b.type === 'False') return false;
    if (/^stringParam_|^booleanParam_/.test(b.type)) {
      const n = ctx.paramNames && ctx.paramNames[b.type];
      return { type: 'param', name: n || b.type };
    }
    const sp = schema.params || [];
    const params = [];
    for (let i = 0; i < sp.length; i++) {
      const ps = sp[i];
      if (NO_INPUT.has(ps.type)) continue;
      const v = b.params[i];
      if (v && typeof v === 'object' && v.type) {
        // collapse single-dropdown reporter blocks like get_pictures
        const def = schema.def && schema.def.params && schema.def.params[i];
        const s2 = Entry.block[v.type];
        if (def && def.type === v.type && !LITERAL_TYPES.has(v.type) && s2) {
          const ins = (s2.params || []).map((p, k) => ({ p, k })).filter((x) => !NO_INPUT.has(x.p.type));
          if (ins.length === 1 && ins[0].p.type !== 'Block') {
            params.push(dynName(ins[0].p, v.params[ins[0].k], ctx, v.type));
            continue;
          }
        }
        params.push(compactBlock(v, ctx));
      } else params.push(dynName(ps, v, ctx, b.type));
    }
    const out = { type: b.type };
    if (/^func_/.test(b.type)) {
      const f = vc().functions_[b.type.slice(5)];
      out.type = 'call';
      out.function = f ? funcName(f) : b.type;
    }
    if (b.type === 'get_func_variable' || b.type === 'set_func_variable') {
      const lvs = (ctx.func && ctx.func.localVariables) || [];
      const lv = lvs.find((x) => x.id === b.params[0]);
      if (lv) params[0] = lv.name;
    }
    while (params.length && (params[params.length - 1] === null || params[params.length - 1] === undefined)) params.pop();
    if (params.length) out.params = params;
    const nStat = (schema.statements || []).length;
    if (nStat && b.statements) {
      out.statements = b.statements.map((s) => (s || []).map((x) => compactBlock(x, ctx)));
    }
    return out;
  };
  function dynName(ps, v, ctx, blockType) {
    if (v === null || v === undefined) return v;
    if (ps.type === 'Keyboard') {
      const opt = (ps.options || []).find((o) => String(o[1]) === String(v));
      const code = Number(v);
      if (code >= 65 && code <= 90) return String.fromCharCode(code).toLowerCase();
      if (code >= 48 && code <= 57) return String(code - 48);
      const rev = { 32: 'space', 13: 'enter', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 9: 'tab', 16: 'shift', 17: 'ctrl', 18: 'alt', 27: 'esc' };
      return rev[code] || (opt ? opt[0] : v);
    }
    if (ps.type !== 'DropdownDynamic') return v;
    const m = typeof ps.menuName === 'string' ? ps.menuName : '';
    const sv = String(v);
    if (/^variables/.test(m)) {
      const x = vc().variables_.find((q) => q.id_ === sv);
      return x ? x.name_ : v;
    }
    if (m === 'lists') {
      const x = vc().lists_.find((q) => q.id_ === sv);
      return x ? x.name_ : v;
    }
    if (m === 'messages') {
      const x = findMessage(sv);
      return x ? x.name : v;
    }
    if (m === 'scenes') {
      const x = M.findScene(sv, { optional: true });
      return x ? x.name : v;
    }
    if (m === 'pictures' && ctx.object) {
      const p = ctx.object.pictures.find((p) => p.id === sv);
      return p ? p.name : v;
    }
    if (m === 'sounds' && ctx.object) {
      const p = ctx.object.sounds.find((p) => p.id === sv);
      return p ? p.name : v;
    }
    if (/sprite|collision|clone|object|textBox/i.test(m)) {
      const o = allObjects().find((o) => o.id === sv);
      return o ? o.name : v;
    }
    return v;
  }

  M.compactScript = function (obj) {
    const json = obj.script.toJSON ? obj.script.toJSON() : JSON.parse(obj.script.stringify ? obj.script.stringify() : '[]');
    const ctx = { object: obj };
    return json.filter((t) => !isCommentThread(t)).map((t) => t.map((b) => M.compactBlock(b, ctx)));
  };

  // ---------------------------------------------------------------- Python preprocessing
  // blank out string contents and comments (same length) so brackets / colons can be scanned safely
  function maskLine(l) {
    let out = '';
    let q = null;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) {
        if (c === '\\' && i + 1 < l.length) {
          out += '  ';
          i++;
          continue;
        }
        if (c === q) {
          q = null;
          out += c;
        } else out += ' ';
        continue;
      }
      if (c === '#') {
        out += ' '.repeat(l.length - i);
        break;
      }
      if (c === '"' || c === "'") q = c;
      out += c;
    }
    return out;
  }
  M.maskLine = maskLine;
  // Entry's parser rejects an if/elif/while condition that starts with "(" and closes it before the end
  // ("if (a - b) >= 3:" → 문법에 맞지 않는 토큰). Wrapping the whole condition once more works.
  function wrapCondition(line) {
    const m = line.match(/^(\s*)(if|elif|while)\b\s*/);
    if (!m) return line;
    const mk = maskLine(line);
    const start = m[0].length;
    if (mk[start] !== '(') return line;
    let depth = 0;
    let close = -1;
    let end = -1;
    for (let i = start; i < mk.length; i++) {
      const c = mk[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        depth--;
        if (depth === 0 && close < 0) close = i;
      } else if (c === ':' && depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0 || close < 0) return line;
    const condEnd = mk.slice(0, end).replace(/\s+$/, '').length;
    if (close === condEnd - 1) return line;
    return line.slice(0, start) + '(' + line.slice(start, condEnd) + ')' + line.slice(condEnd);
  }
  M.wrapCondition = wrapCondition;
  // Entry maps Entry.stop_sound() to "배경음악 멈추기" (stop_bgm) instead of "모든 소리 멈추기".
  // Replace the calls by markers and turn them into the intended blocks after parsing.
  const SILENT = '__MCP_SILENT__';
  const STOP_BGM = '__MCP_STOP_BGM__';
  function markSoundCalls(line) {
    return line
      .replace(/\bEntry\.stop_sound\(\s*(?:(["'])(all|thisOnly|other_objects)\1)?\s*\)/g, (s, q, t) => `Entry.print("${SILENT}${t || 'all'}")`)
      .replace(/\bEntry\.stop_bgm\(\s*\)/g, `Entry.print("${STOP_BGM}")`);
  }
  function unmarkSoundCalls(threads, obj) {
    const ctx = { object: obj, warnings: [], created: [], count: 0 };
    const markerOf = (b) => {
      if (!b || b.type !== 'dialog') return null;
      const p = (b.params || [])[0];
      const s = typeof p === 'string' ? p : p && p.type === 'text' ? (p.params || [])[0] : null;
      return typeof s === 'string' && (s.startsWith(SILENT) || s === STOP_BGM) ? s : null;
    };
    const fixArr = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (!b || typeof b !== 'object') continue;
        const mk = markerOf(b);
        if (mk) {
          const nb = mk === STOP_BGM ? M.normalizeBlock({ type: 'stop_bgm' }, ctx) : M.normalizeBlock({ type: 'sound_silent_all', params: [mk.slice(SILENT.length) || 'all'] }, ctx);
          if (b.x !== undefined) nb.x = b.x;
          if (b.y !== undefined) nb.y = b.y;
          arr[i] = nb;
          continue;
        }
        (b.statements || []).forEach(fixArr);
      }
    };
    (threads || []).forEach(fixArr);
  }
  // Entry's parser has no "elif" (it fails with "reading 'map'"). Rewrite each elif as an if inside else:
  //   elif B:  →  else:
  //                   if B:
  // and indent the rest of that if-chain one level. map[i] = index of the user's line for output line i.
  function expandElif(src) {
    let lines = src.slice();
    let map = src.map((l, i) => i);
    const indentOf = (l) => l.match(/^\s*/)[0].length;
    for (let guard = 0; guard < 1000; guard++) {
      const e = lines.findIndex((l) => /^\s*elif\b/.test(maskLine(l)));
      if (e < 0) break;
      const ind = indentOf(lines[e]);
      let j = e + 1;
      while (j < lines.length) {
        const l = lines[j];
        if (!l.trim() || /^\s*#/.test(l)) {
          j++;
          continue;
        }
        const i2 = indentOf(l);
        if (i2 > ind || (i2 === ind && /^\s*(elif|else)\b/.test(l))) j++;
        else break;
      }
      // trailing blank / comment lines belong after the chain
      while (j > e + 1 && (!lines[j - 1].trim() || /^\s*#/.test(lines[j - 1]))) j--;
      const pad = ' '.repeat(ind);
      const head = [pad + 'else:', pad + '    if' + lines[e].slice(ind + 4)];
      const body = lines.slice(e + 1, j).map((l) => (l.trim() ? '    ' + l : l));
      lines = lines.slice(0, e).concat(head, body, lines.slice(j));
      map = map.slice(0, e).concat([map[e], map[e]], map.slice(e + 1, j), map.slice(j));
    }
    return { lines, map };
  }
  M.expandElif = expandElif;

  // "for i in range(n)" becomes "n번 반복하기": i never gets a value (error, or silently a wrong global i)
  function checkForRange(lines) {
    for (let i = 0; i < lines.length; i++) {
      const m = maskLine(lines[i]).match(/^(\s*)for\s+([\p{L}_][\p{L}\p{N}_]*)\s+in\s+range\s*\(/u);
      if (!m || m[2] === '_') continue;
      const ind = m[1].length;
      const name = m[2];
      const re = new RegExp('(^|[^\\p{L}\\p{N}_.])' + name + '(?![\\p{L}\\p{N}_])', 'u');
      const sameLine = maskLine(lines[i]).replace(/^[^:]*:/, '');
      const body = [];
      if (sameLine.trim()) body.push([i, sameLine]);
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        if (lines[j].match(/^\s*/)[0].length <= ind) break;
        body.push([j, maskLine(lines[j])]);
      }
      const hit = body.find(([, t]) => re.test(t));
      if (hit) {
        fail(`파이썬 변환 오류 (line ${hit[0] + 1}): for ${name} in range(...)의 ${name}는 엔트리에서 쓸 수 없습니다. 엔트리는 이 for 문을 'n번 반복하기'로 바꾸고 ${name}에 값을 넣지 않습니다. ` + `반복 앞에 ${name} = 0 을 두고 반복 안 끝에서 ${name} += 1 하세요 (for 문은 for _ in range(n) 처럼).\n> ${lines[hit[0]].trim()}`);
      }
    }
  }

  // "undefined command" errors: suggest the closest Entry.* commands, or say that a user function is missing
  const PY_SYNONYMS = { say: 'print', speak: 'print', sleep: 'wait_for_sec', wait: 'wait_for_sec', goto: 'set_xy', go_to: 'set_xy' };
  let pyCommands = null;
  function entryPyCommands() {
    if (pyCommands) return pyCommands;
    const set = new Set();
    Object.values(Entry.block).forEach((b) => {
      const py = b && b.syntax && b.syntax.py;
      (Array.isArray(py) ? py : []).forEach((s) => {
        const m = String(typeof s === 'string' ? s : (s && s.syntax) || '').match(/^Entry\.([A-Za-z_][\w]*)\(/);
        if (m) set.add(m[1]);
      });
    });
    return (pyCommands = [...set]);
  }
  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function commandHint(line, masked, raw) {
    let out = '';
    const cmds = entryPyCommands();
    (line.match(/\bEntry\.([A-Za-z_]\w*)\s*\(/g) || []).forEach((call) => {
      const name = call.replace(/^Entry\./, '').replace(/\s*\($/, '');
      if (cmds.includes(name)) return;
      const near = cmds
        .map((c) => [c, editDistance(name, c)])
        .filter(([c, d]) => d <= Math.max(2, Math.floor(name.length / 3)) || c.startsWith(name) || name.startsWith(c))
        .sort((x, y) => x[1] - y[1])
        .slice(0, 3)
        .map(([c]) => c);
      if (PY_SYNONYMS[name] && !near.includes(PY_SYNONYMS[name])) near.unshift(PY_SYNONYMS[name]);
      // Entry.set_variable("점수", 0) and the like: Entry Python has no variable commands, variables are plain names
      if (/variable|^var_|_var$/i.test(name)) {
        // `line` has its strings masked out, so read the name from the raw line
        const v = ((String(raw || '').match(new RegExp('Entry\\.' + name + '\\s*\\(\\s*["\']([^"\']+)["\']')) || [])[1] || '').trim() || '점수';
        out += `\n도움말: Entry.${name}는 없는 명령입니다. 엔트리파이썬에서 변수는 명령 없이 이름 그대로 씁니다: ${v} = 0, ${v} += 1, Entry.print(${v}). 변수는 먼저 만들어 두세요(entry_data 또는 __entryMcp.dataOp).`;
        return;
      }
      out += `\n도움말: Entry.${name}는 없는 명령입니다.` + (near.length ? ` 비슷한 명령: ${near.map((c) => 'Entry.' + c + '()').join(', ')}` : '') + ' (entry_block_reference {query:"키워드"} 또는 __entryMcp.blockReference({query:"키워드"})로 찾을 수 있습니다)';
    });
    const BUILTIN = new Set(['len', 'range', 'int', 'float', 'str', 'abs', 'print', 'if', 'while', 'for', 'and', 'or', 'not', 'in', 'def', 'return']);
    (line.match(/(^|[^\w.])([\p{L}_][\p{L}\p{N}_]*)\s*\(/gu) || []).forEach((m) => {
      const name = m.replace(/^[^\p{L}_]*/u, '').replace(/\s*\($/, '');
      if (BUILTIN.has(name) || /^when_/.test(name)) return;
      const defined = new RegExp('(^|\\n)\\s*def\\s+' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\(', 'u').test(masked);
      if (!defined && !Object.values(vc().functions_).some((f) => funcName(f) === name)) out += `\n도움말: 함수 ${name}()가 없습니다. 이 코드 안에 def ${name}(...):로 정의하거나 entry_define_function(또는 __entryMcp.defineFunction)으로 먼저 만드세요.`;
    });
    return out;
  }

  // ---------------------------------------------------------------- Python <-> blocks
  M.pythonToThreads = function (code, obj) {
    if (obj) Entry.container.selectObject(obj.id);
    // keep line numbers: replace import lines by blank lines
    const userLines = String(code).replace(/\r\n/g, '\n').replace(/\t/g, '    ').split('\n').map((l) => (/^\s*(import|from)\s+\w+/.test(l) ? '' : l));
    checkForRange(userLines);
    const pre = expandElif(userLines);
    const lines = pre.lines.map((l) => markSoundCalls(wrapCondition(l)));
    const header = '# ' + (obj ? obj.name : 'object') + '\n\nimport Entry\n\n';
    const text = header + lines.join('\n') + '\n';
    // Entry converts a variable that is read before its first assignment (in parse order) into a
    // string literal, and fails inside functions. Pre-declare every assigned name as a (hidden) global.
    const params = new Set();
    lines.forEach((l) => {
      const m = l.match(/^\s*def\s+[^\s(]+\s*\(([^)]*)\)/);
      if (m) m[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => params.add(s));
    });
    const V = vc();
    const assigned = new Set();
    lines.forEach((l) => {
      const m = l.match(/^\s*([\p{L}_][\p{L}\p{N}_]*)\s*(?:[+\-*/%]|\/\/|\*\*)?=(?!=)/u);
      if (m && !params.has(m[1])) assigned.add(m[1]);
    });
    const newVars = [...assigned].filter((n) => !V.variables_.some((v) => v.name_ === n) && !V.lists_.some((v) => v.name_ === n));
    if (newVars.length) {
      V.appendVariables(newVars.map((n) => ({ name: n, id: hash(), variableType: 'variable', value: 0, visible: false, object: null })));
    }
    // Entry's converter fails on calls to a user function that does not exist yet
    // (recursion / forward references). Pre-create stubs for new user functions first.
    try {
      const existingFns = new Set(Object.values(vc().functions_).map((f) => funcName(f)));
      const stubs = [];
      lines.forEach((l) => {
        const m = l.match(/^def\s+([^\s(]+)\s*\(([^)]*)\)\s*:/);
        if (m && !/^when_/.test(m[1]) && !existingFns.has(m[1])) stubs.push(`def ${m[1]}(${m[2]}):\n    Entry.wait_for_sec(0)\n`);
      });
      if (stubs.length) {
        const p0 = new Entry.Parser(null);
        p0.setParser(Entry.Vim.WORKSPACE_MODE, Entry.Vim.PARSER_TYPE_PY_TO_BLOCK);
        const g0 = new Entry.PyAstGenerator();
        const a0 = p0.makeThreads(header + stubs.join('\n') + '\n').map((t) => t.length && g0.generate(t)).filter((a) => a && a.body.length);
        p0._execParser.Programs(a0);
      }
    } catch (e) {}
    const p = new Entry.Parser(null);
    p.setParser(Entry.Vim.WORKSPACE_MODE, Entry.Vim.PARSER_TYPE_PY_TO_BLOCK);
    const threads = p.makeThreads(text);
    // where does each thread start in the user's code? (for error line numbers)
    const starts = [];
    const firstContent = [];
    let pos = 0;
    threads.forEach((t, k) => {
      const tl = t.split('\n');
      const f = tl.findIndex((x) => x.trim() !== '');
      firstContent[k] = f;
      if (f < 0) {
        starts[k] = pos;
        return;
      }
      let u = lines.indexOf(tl[f], pos);
      if (u < 0) u = pos;
      starts[k] = u;
      pos = u + 1;
    });
    const toUserLine = (k, t) => (k === undefined || firstContent[k] < 0 ? undefined : starts[k] + (t - 1 - firstContent[k]) + 1);
    const gen = new Entry.PyAstGenerator();
    const asts = [];
    const astThread = new Map();
    let curThread;
    const ep = p._execParser;
    const origNode = ep.Node;
    ep.Node = function (node) {
      if (astThread.has(node)) curThread = astThread.get(node);
      return origNode.apply(this, arguments);
    };
    try {
      for (let k = 0; k < threads.length; k++) {
        const t = threads[k];
        if (!t.length) continue;
        curThread = k;
        const a = gen.generate(t);
        if (a && a.body.length) {
          asts.push(a);
          astThread.set(a, k);
        }
      }
      curThread = undefined;
      const out = ep.Programs(asts);
      unmarkSoundCalls(out, obj);
      return out;
    } catch (e) {
      let line;
      try {
        if (e && e.loc && e.loc.line) line = toUserLine(curThread, e.loc.line);
        else if (e && e.line && e.line.start) line = toUserLine(curThread, e.line.start.line);
        if (line !== undefined && (line < 1 || line > lines.length + 1)) line = undefined;
        if (line !== undefined && pre.map[line - 1] !== undefined) line = pre.map[line - 1] + 1; // back to the user's numbering
      } catch (x) {}
      const msg = [e.title, e.subject && '[' + e.subject + ']', e.keyword && "'" + e.keyword + "'", e.message].filter(Boolean).join(' ');
      let hint = '';
      const masked = userLines.map(maskLine).join('\n');
      if (/(^|[^\w.])str\s*\(/.test(masked)) hint += '\n도움말: 엔트리파이썬은 str()을 지원하지 않습니다. "점수: " + 점수 처럼 그냥 +로 이으면 엔트리가 글자로 이어 붙입니다.';
      if (line !== undefined && userLines[line - 1] !== undefined) {
        try {
          hint += commandHint(maskLine(userLines[line - 1]), masked, userLines[line - 1]);
        } catch (x) {}
      }
      fail('파이썬 변환 오류' + (line !== undefined ? ` (line ${line})` : '') + ': ' + msg + (line !== undefined && userLines[line - 1] !== undefined ? '\n> ' + userLines[line - 1] : '') + hint);
    }
  };

  M.threadsToPython = function (obj, threadsJson) {
    Entry.container.selectObject(obj.id);
    const p = new Entry.Parser(null);
    p.setParser(Entry.Vim.WORKSPACE_MODE, Entry.Vim.PARSER_TYPE_BLOCK_TO_PY);
    let code = obj.script;
    if (threadsJson) code = new Entry.Code(threadsJson.filter((t) => !isCommentThread(t)), obj);
    else if (obj.script.toJSON().some(isCommentThread)) code = new Entry.Code(obj.script.toJSON().filter((t) => !isCommentThread(t)), obj);
    return p.parse(code, Entry.Parser.PARSE_GENERAL);
  };
  // python for reading: Entry puts every global variable / list (with all list items) on top of each
  // conversion, so a big project repeats hundreds of lines per object. Drop that header (values: entry_status).
  M.pyCode = function (obj, threadsJson) {
    const t = String(M.threadsToPython(obj, threadsJson) || '');
    const ls = t.split('\n');
    let k = 0;
    while (k < ls.length && /^[^\s#][^=]*=[^=]/.test(ls[k]) && !/^def\s/.test(ls[k])) k++;
    while (k < ls.length && !ls[k].trim()) k++;
    return k ? ls.slice(k).join('\n') : t;
  };

  // Entry-Python event names ("def when_start_scene():"), read from the blocks' own python syntax.
  // block type -> python name, e.g. when_scene_start -> when_start_scene
  let _pyEvents = null;
  function pyEvents() {
    if (_pyEvents) return _pyEvents;
    const map = new Map();
    Object.keys(Entry.block || {}).forEach((type) => {
      const b = Entry.block[type];
      const py = b && b.syntax && b.syntax.py;
      (Array.isArray(py) ? py : py ? [py] : []).forEach((x) => {
        const m = /^def\s+(when_\w+)\s*\(/.exec(String(typeof x === 'string' ? x : (x && x.syntax) || ''));
        if (m && !map.has(type)) map.set(type, m[1]);
      });
    });
    _pyEvents = { byType: map, names: new Set(map.values()) };
    return _pyEvents;
  }
  // def when_xxx(): that is not an event name silently becomes a plain function (it never starts by itself)
  function pyEventTypos(python) {
    const ev = pyEvents();
    if (!ev.names.size) return [];
    const defs = [...new Set([...String(python).matchAll(/^\s*def\s+(when_\w+)\s*\(/gm)].map((m) => m[1]))];
    const key = (n) => n.split('_').sort().join('_');
    return defs
      .filter((n) => !ev.names.has(n))
      .map((n) => {
        const guess = ev.byType.get(n) || [...ev.names].find((e) => key(e) === key(n));
        return `def ${n}()는 엔트리 이벤트가 아니라 일반 함수가 됩니다(저절로 실행되지 않음)${guess ? `. 이벤트는 def ${guess}()` : '. entry_block_reference {category:"start"}로 이벤트 이름을 확인하세요'}`;
      });
  }

  // Entry-Python uses different names than the block values for some dropdowns
  // (e.g. python "mouse_pointer" == block "mouse", python "edge" == block "wall").
  // Writing the block value in python yields an invalid block value; fix it via Entry.CodeMap.
  const DYN_SPECIAL = new Set(['mouse', 'self', 'wall', 'wall_up', 'wall_down', 'wall_left', 'wall_right', 'null', 'next', 'prev']);
  function fixPyValues(blocks, warnings) {
    (blocks || []).forEach(function fix(b) {
      if (!b || typeof b !== 'object') return;
      const schema = Entry.block[b.type];
      const cm = Entry.CodeMap && Entry.CodeMap.Entry && Entry.CodeMap.Entry[b.type];
      (b.params || []).forEach((v, i) => {
        if (v && typeof v === 'object') return fix(v);
        if (typeof v !== 'string' || !schema || !cm || !cm[i]) return;
        const ps = (schema.params || [])[i] || {};
        let valid = true;
        if (ps.type === 'Dropdown') valid = (ps.options || []).some((o) => Array.isArray(o) && String(o[1]) === v);
        else if (ps.type === 'DropdownDynamic') valid = DYN_SPECIAL.has(v) || allObjects().some((o) => o.id === v) || scenes().some((s) => s.id === v);
        if (!valid && cm[i][v] !== undefined) {
          b.params[i] = cm[i][v];
          warnings.push(`${b.type}: 파이썬 값 "${v}"를 블록 값 "${cm[i][v]}"로 자동 보정 (엔트리파이썬에서는 해당 이름 표기를 확인하세요)`);
        }
      });
      (b.statements || []).forEach((s) => (s || []).forEach(fix));
    });
  }

  // ---------------------------------------------------------------- generative-AI watermark
  // Every project touched through this MCP is marked without anything visible on the stage or code board:
  //  1) (removed: visible memo) – old memos are cleaned up when a script is rewritten or the project is saved,
  //  2) a hidden global variable describing the AI involvement (first/last edit date),
  //  3) an invisible pattern: every block / object / variable / list / message / function / picture the MCP
  //     creates gets a 6-char id whose char-code sum % 31 === 7
  //     (Entry's own ids are 4 chars, so they never match; ids survive save/load and moving blocks).
  const WM = { tag: '[생성형 AI 사용 표시]', varName: 'AI_생성_표시', mod: 31, rem: 7 };
  const ID_CH = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const idSum = (id) => [...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0);
  const isMarkedId = (id) => typeof id === 'string' && id.length === 6 && idSum(id) % WM.mod === WM.rem;
  function markedId() {
    for (;;) {
      let id = '';
      for (let i = 0; i < 6; i++) id += ID_CH[Math.floor(Math.random() * ID_CH.length)];
      if (isMarkedId(id)) return id;
    }
  }
  // give every block (incl. nested value blocks) in thread JSON a watermark id
  function markIds(x) {
    if (Array.isArray(x)) return x.forEach(markIds);
    if (!x || typeof x !== 'object') return;
    if (typeof x.type === 'string' && x.type !== 'comment') x.id = markedId();
    markIds(x.params);
    markIds(x.statements);
  }
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const isMemoThread = (t) => !!(t && t[0] && t[0].type === 'comment' && String(t[0].value || '').includes(WM.tag));
  const isCommentThread = (t) => !!(t && t[0] && t[0].type === 'comment');
  M.ensureWatermarkVar = function () {
    const V = vc();
    let v = V.variables_.find((x) => x.name_ === WM.varName && !x.object_);
    const first = v ? (String(v.getValue ? v.getValue() : v.value_).match(/처음 (\d{4}-\d{2}-\d{2})/) || [])[1] : null;
    const text = `이 작품은 Entry MCP(entry-offline-mcp)를 통해 생성형 AI가 제작·편집에 참여했습니다 · 처음 ${first || today()} · 최근 ${today()}`;
    if (!v) {
      V.appendVariables([{ name: WM.varName, id: hash(), variableType: 'variable', value: text, visible: false, object: null }]);
      try { V.updateList(); } catch (e) {}
    } else if (v.setValue) v.setValue(text);
    return text;
  };
  // remove memos left by older versions of this MCP
  M.removeMemos = function () {
    let removed = 0;
    allObjects().forEach((o) => {
      let json;
      try { json = o.script.toJSON(); } catch (e) { return; }
      const keep = json.filter((t) => !isMemoThread(t));
      if (keep.length !== json.length) { removed += json.length - keep.length; o.script.load(keep); }
    });
    return removed;
  };
  M.watermarkInfo = function () {
    const V = vc();
    let memos = 0, blocks = 0, patternBlocks = 0;
    const walk = (x) => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (typeof x.type === 'string' && x.type !== 'comment' && x.id) { blocks++; if (isMarkedId(x.id)) patternBlocks++; }
      walk(x.params);
      walk(x.statements);
    };
    const codes = allObjects().map((o) => o.script);
    Object.values(V.functions_).forEach((f) => f.content && codes.push(f.content));
    codes.forEach((code) => {
      let json = [];
      try { json = code.toJSON(); } catch (e) {}
      json.forEach((t) => { if (isMemoThread(t)) memos++; else walk(t); });
    });
    const ents = [].concat(allObjects().map((o) => o.id), V.variables_.map((x) => x.id_), V.lists_.map((x) => x.id_), V.messages_.map((x) => x.id), Object.keys(V.functions_));
    allObjects().forEach((o) => (o.pictures || []).forEach((p) => ents.push(p.id)));
    const markedEntities = ents.filter(isMarkedId).length;
    const ratio = blocks ? patternBlocks / blocks : 0;
    const v = V.variables_.find((x) => x.name_ === WM.varName && !x.object_);
    const patternDetected = patternBlocks > 0 || markedEntities > 0;
    return { marked: !!(v || patternDetected), variable: v ? (v.getValue ? v.getValue() : v.value_) : null, patternBlocks, blocks, patternRatio: Math.round(ratio * 100) / 100, markedEntities, patternDetected, oldMemos: memos };
  };

  // ---------------------------------------------------------------- script set
  function layoutThreads(threads) {
    let y = 40;
    threads.forEach((t, i) => {
      if (!t[0]) return;
      if (t[0].x === undefined) t[0].x = 40;
      if (t[0].y === undefined) {
        t[0].y = y;
      }
      y = (t[0].y || y) + 40 + countBlocks(t) * 34;
    });
    return threads;
  }
  function countBlocks(arr) {
    let n = 0;
    (arr || []).forEach((b) => {
      if (!b) return;
      n++;
      (b.statements || []).forEach((s) => (n += countBlocks(s) + 1));
    });
    return n;
  }

  // Entry.engine.isState() matches by substring, so isState('stop') is already true while the engine is
  // still 'stopping' (variables are restored only at the end of stopping). Compare the state exactly.
  M.ensureStopped = async function () {
    const st = () => Entry.engine.state;
    if (st() === 'stop') {
      M._runSnap = null; // stopped earlier (Entry restored the values then); later changes are deliberate
      return;
    }
    if (st() === 'run' || st() === 'pause') Entry.engine.toggleStop();
    for (let i = 0; i < 100 && st() !== 'stop'; i++) await sleep(100);
    if (st() !== 'stop') fail(`실행을 멈추지 못했습니다 (엔진 상태: ${st()}). 끝나지 않는 비동기 블록이 있을 수 있습니다. 잠시 뒤 entry_run stop을 다시 부르세요.`);
    await sleep(150);
    M.afterStop();
  };

  M.setScript = async function ({ object, blocks, python, mode }) {
    await M.ensureStopped();
    const obj = M.findObject(object);
    Entry.container.selectObject(obj.id);
    await sleep(50);
    const ctx = { object: obj, warnings: [], created: [], count: 0, autoCreateMessages: true, strict: true };
    const dataNames = () => new Set([...vc().variables_.map((v) => '변수:' + v.name_), ...vc().lists_.map((v) => '리스트:' + v.name_), ...vc().messages_.map((m) => '신호:' + m.name), ...Object.values(vc().functions_).map((f) => '함수:' + funcName(f))]);
    const beforeNames = dataNames();
    const beforeVars = beforeNames.size;
    const beforeDataIds = new Set([...vc().variables_.map((v) => v.id_), ...vc().lists_.map((v) => v.id_)]);
    let threads;
    if (python !== undefined && python !== null) {
      // Entry's own parser output is already in Entry's native format – load as-is.
      const V = vc();
      const before = { v: new Set(V.variables_.map((x) => x.id_)), l: new Set(V.lists_.map((x) => x.id_)), f: new Set(Object.keys(V.functions_)) };
      const rollback = () => {
        try {
          V.variables_.filter((x) => !before.v.has(x.id_)).forEach((x) => V.removeVariable(x));
          V.lists_.filter((x) => !before.l.has(x.id_)).forEach((x) => V.removeList(x));
          Object.keys(V.functions_).filter((id) => !before.f.has(id)).forEach((id) => V.removeFunction({ id }));
        } catch (e) {}
      };
      try {
        threads = M.pythonToThreads(python, obj);
        const bad = JSON.stringify(threads).includes('__pythonRuntime');
        // a variable that is only read (never declared) silently becomes a text literal
        const stripped = String(python).replace(/#.*$/gm, '').replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
        const idents = new Set(stripped.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || []);
        const undeclared = new Set();
        (function walk(x) {
          if (Array.isArray(x)) return x.forEach(walk);
          if (!x || typeof x !== 'object') return;
          if (x.type === 'text' && typeof (x.params || [])[0] === 'string' && idents.has(x.params[0]) && !V.variables_.some((v) => v.name_ === x.params[0]) && !V.lists_.some((v) => v.name_ === x.params[0])) undeclared.add(x.params[0]);
          walk(x.params);
          walk(x.statements);
        })(threads);
        if (undeclared.size) fail(`파이썬 변환 오류: 선언되지 않은 변수 ${[...undeclared].map((n) => "'" + n + "'").join(', ')} — 엔트리가 문자열로 바꿔버립니다. 이 코드에서 값을 대입하거나(예: 이름 = 0) entry_data로 먼저 만들거나, 그 변수를 대입하는 오브젝트의 스크립트를 먼저 설정하세요.`);
        if (bad) fail('파이썬 변환 오류: 리스트 리터럴([...])은 엔트리파이썬이 지원하지 않습니다 (변수에 쓰레기 값이 들어감). 리스트는 entry_data {kind:"list", action:"add", items:[...]}로 먼저 만들고, 코드에서는 목록.append(x) / 목록[i] / 목록[i] = x 로 다루세요.');
      } catch (e) {
        rollback();
        throw e;
      }
      threads.forEach((t) => fixPyValues(t, ctx.warnings));
      pyEventTypos(python).forEach((w) => ctx.warnings.push(w));
      ctx.count = countBlocks([].concat(...threads.map((t) => t || [])));
      const masked = String(python).split('\n').map(maskLine).join('\n');
      if (/\.find\s*\(/.test(masked)) ctx.warnings.push('s.find(x)는 엔트리에서 1부터 센 위치이고, 없으면 0입니다 (파이썬은 0부터, 없으면 -1). 비교하는 값을 확인하세요.');
      // "" + a + b: only the first + becomes "합치기"; the next + is a number addition (a="1", b="2" -> 3)
      const isEmptyText = (q) => q === '' || (q && typeof q === 'object' && (q.type === 'text' || q.type === 'number') && (q.params || [])[0] === '');
      let emptyConcat = false;
      (function walk(x) {
        if (emptyConcat) return;
        if (Array.isArray(x)) return x.forEach(walk);
        if (!x || typeof x !== 'object') return;
        if (x.type === 'calc_basic' && (x.params || []).includes('PLUS') && x.params.some((p) => p && p.type === 'combine_something' && (p.params || []).some(isEmptyText))) emptyConcat = true;
        walk(x.params);
        walk(x.statements);
      })(threads);
      if (emptyConcat) ctx.warnings.push('"" + a + b 처럼 쓰면 첫 +만 글자 합치기이고 다음 +는 계산 블록(더하기)이 됩니다. 두 값이 숫자처럼 보이면 숫자로 더해집니다(a="1", b="2" → 3). 이어 붙이려면 사이에 글자를 넣거나(a + "_" + b) blocks의 combine_something을 쓰세요.');
    } else {
      threads = M.normalizeThreads(blocks || [], ctx);
    }
    let existing = [];
    if (mode === 'append') existing = obj.script.toJSON().filter((t) => !isMemoThread(t));
    markIds(threads);
    const all = existing.concat(layoutThreads(threads));
    obj.script.load(all);
    M.ensureWatermarkVar();
    // refresh board if this object is shown
    await M.refreshBoard(obj);
    const afterNames = dataNames();
    afterNames.forEach((n) => {
      if (!beforeNames.has(n) && !ctx.created.includes(n)) ctx.created.push(n);
    });
    // variables the script brought in (e.g. python self.x) start visible on the stage: hide them
    const hidden = [];
    [...vc().variables_, ...vc().lists_].forEach((v) => {
      if (beforeDataIds.has(v.id_) || v.name_ === WM.varName) return;
      try {
        if (v.isVisible && v.isVisible()) {
          v.setVisible(false);
          v.updateView && v.updateView();
          hidden.push(v.name_);
        }
      } catch (e) {}
    });
    if (afterNames.size !== beforeVars || hidden.length) {
      vc().updateList();
    }
    const res = { object: obj.name, threads: threads.length, blocks: ctx.count, totalThreads: obj.script.getThreads().length, warnings: ctx.warnings, created: ctx.created };
    if (hidden.length) res.hiddenNewVariables = { names: hidden, note: '스크립트 때문에 새로 생긴 변수를 무대에서 숨겼습니다. 보이게 하려면 entry_data set visible:true' };
    return res;
  };

  M.refreshBoard = async function (obj) {
    try {
      const ws = Entry.getMainWS();
      if (!ws) return;
      if (Entry.playground.object !== obj) Entry.container.selectObject(obj.id);
      if (ws.getMode && ws.getMode() === Entry.Workspace.MODE_VIMBOARD) {
        // re-render python text
        Entry.playground.injectObject && Entry.playground.injectObject(obj);
        try {
          ws.codeToText(obj.script, ws.mode === undefined ? undefined : { textType: Entry.Vim.TEXT_TYPE_PY, runType: Entry.Vim.WORKSPACE_MODE, boardType: Entry.Workspace.MODE_VIMBOARD });
        } catch (e) {}
      } else {
        ws.changeBoardCode(obj.script);
        await sleep(30);
        try {
          obj.script.view && obj.script.view.reDraw();
          ws.board.alignThreads && ws.board.alignThreads();
        } catch (e) {}
      }
    } catch (e) {}
  };

  // ---------------------------------------------------------------- functions
  M.defineFunction = async function ({ name, params, kind, body, python, returnValue, localVariables, replace }) {
    await M.ensureStopped();
    M.ensureWatermarkVar();
    if (!name) fail('name이 필요합니다.');
    const existing = findFunction(name);
    // Entry deletes every call block of a function when it is removed: keep the scripts that call it
    // and put them back after the new definition (same id), so redefining does not break callers.
    let callers = null;
    if (existing) {
      if (replace === false) fail(`함수 "${name}"가 이미 있습니다.`);
      const ft = '"func_' + existing.id + '"';
      const calls = (json) => JSON.stringify(json).split(ft).length - 1;
      callers = { objects: [], funcs: [], count: 0 };
      allObjects().forEach((o) => {
        const json = o.script.toJSON();
        const n = calls(json);
        if (n) {
          callers.objects.push({ o, json });
          callers.count += n;
        }
      });
      Object.values(vc().functions_).forEach((f) => {
        if (f.id === existing.id) return;
        const json = f.content.toJSON();
        const n = calls(json);
        if (n) {
          callers.funcs.push({ f, json });
          callers.count += n;
        }
      });
      try {
        callers.original = (vc().getFunctionJSON ? vc().getFunctionJSON() : []).find((f) => f.id === existing.id) || null;
      } catch (e) {}
      vc().removeFunction({ id: existing.id });
    }
    const funcId = existing ? existing.id : hash();
    const pList = params || [];
    const paramTypes = {};
    // build label chain from the end
    let chain = null;
    const chainParts = [{ kind: 'label', value: name }].concat(
      pList.map((p) => (typeof p === 'string' ? { kind: 'string', name: p } : p.label ? { kind: 'label', value: p.label } : { kind: p.type === 'boolean' ? 'boolean' : 'string', name: p.name }))
    );
    const pblocks = chainParts.map((cp) => {
      if (cp.kind === 'label') return null;
      const t = (cp.kind === 'boolean' ? 'booleanParam_' : 'stringParam_') + hash();
      paramTypes[cp.name] = t;
      return t;
    });
    for (let i = chainParts.length - 1; i >= 0; i--) {
      const cp = chainParts[i];
      if (cp.kind === 'label') chain = { id: hash(), type: 'function_field_label', params: [String(cp.value), chain] };
      else chain = { id: hash(), type: cp.kind === 'boolean' ? 'function_field_boolean' : 'function_field_string', params: [{ id: hash(), type: pblocks[i], params: [] }, chain] };
    }
    const lvs = (localVariables || []).map((lv) => (typeof lv === 'string' ? { name: lv, value: 0 } : lv)).map((lv) => ({ name: lv.name, value: lv.value !== undefined ? lv.value : 0, id: funcId + '_' + hash() }));
    const fctx = { object: Entry.playground.object, warnings: [], created: [], count: 0, autoCreateMessages: true, strict: true, funcParams: paramTypes, func: { localVariables: lvs } };
    // Param schemas don't exist until the function is registered, so register temporarily with empty body first.
    const isValue = kind === 'value';
    const header = isValue
      ? { id: hash(), type: 'function_create_value', params: [chain, null, null, { id: hash(), type: 'text', params: [''] }], statements: [[]], x: 40, y: 40 }
      : { id: hash(), type: 'function_create', params: [chain, null], statements: [[]], x: 40, y: 40 };
    const funcJson = { id: funcId, type: isValue ? 'value' : 'normal', localVariables: lvs, useLocalVariables: lvs.length > 0, content: JSON.stringify([[header]]) };
    vc().appendFunctions([funcJson]);
    // now param block schemas exist -> normalize body
    let bodyThreads;
    if (python) {
      fail('함수 본문은 blocks(JSON)로 지정하세요. (파이썬으로 함수를 만들려면 entry_set_script의 python 코드 안에 def 함수를 작성하면 자동 생성됩니다)');
    }
    try {
      bodyThreads = (body || []).map((b) => M.normalizeBlock(b, fctx));
      header.statements = [bodyThreads];
      if (isValue) {
        const rv = returnValue === undefined ? '' : returnValue;
        header.params[3] = typeof rv === 'object' && rv !== null ? M.normalizeBlock(rv, fctx) : literalBlock(rv, { type: 'text' });
        if (!header.params[3].id) header.params[3] = M.normalizeBlock(header.params[3], fctx);
      }
    } catch (e) {
      // bad body: drop the half-made function and put the old one (and its callers) back
      try {
        vc().removeFunction({ id: funcId });
        if (callers && callers.original) {
          vc().appendFunctions([callers.original]);
          restoreCallers(callers);
        }
        vc().updateList();
      } catch (x) {}
      throw e;
    }
    vc().removeFunction({ id: funcId });
    funcJson.content = JSON.stringify([[header]]);
    vc().appendFunctions([funcJson]);
    vc().updateList();
    const keptCalls = restoreCallers(callers);
    try {
      Entry.playground.blockMenu && Entry.playground.blockMenu.deleteRendered && Entry.playground.blockMenu.deleteRendered('func');
      Entry.playground.reloadPlayground();
    } catch (e) {}
    const res = { id: funcId, name, kind: isValue ? 'value' : 'normal', blockType: 'func_' + funcId, params: Object.keys(paramTypes), blocks: fctx.count, warnings: fctx.warnings };
    if (keptCalls) res.keptCalls = keptCalls;
    return res;
  };
  // put back the scripts that called a function after it was removed and defined again under the same id
  function restoreCallers(callers) {
    if (!callers || !callers.count) return 0;
    callers.objects.forEach(({ o, json }) => {
      try {
        o.script.load(json);
      } catch (e) {}
    });
    callers.funcs.forEach(({ f, json }) => {
      try {
        const live = vc().functions_[f.id];
        if (live) live.content.load(json);
      } catch (e) {}
    });
    try {
      if (Entry.playground.object) M.refreshBoard(Entry.playground.object);
    } catch (e) {}
    return callers.count;
  }

  M.functionInfo = function (f, withBody) {
    const chain = funcLabelChain(f);
    const info = { id: f.id, name: funcName(f), kind: f.type || 'normal', blockType: 'func_' + f.id, signature: chain.map((c) => (c.kind === 'label' ? c.value : '(' + c.kind + ')')).join(' '), localVariables: (f.localVariables || []).map((x) => x.name) };
    if (withBody) {
      try {
        const def = f.content.getEventMap('funcDef')[0];
        const js = def.toJSON();
        const paramNames = {};
        let idx = 0;
        let cur = js.params[0];
        while (cur) {
          if (cur.type !== 'function_field_label' && cur.params[0]) paramNames[cur.params[0].type] = 'param' + ++idx;
          cur = cur.params[1];
        }
        const ctx = { paramNames, func: f, object: Entry.playground.object };
        info.body = (js.statements[0] || []).map((b) => M.compactBlock(b, ctx));
        if (js.type === 'function_create_value') info.returnValue = M.compactBlock(js.params[3], ctx);
      } catch (e) {
        info.bodyError = e.message;
      }
    }
    return info;
  };

  // ---------------------------------------------------------------- summary
  // Values equal to Entry's defaults are left out (rotation 0, direction 90, visible, rotateMethod free,
  // unlocked, no sounds, no script, black text on white): a big project lists dozens of objects.
  M.objectInfo = function (o, opts) {
    const e = o.entity;
    const info = {
      id: o.id,
      name: o.name,
      type: o.objectType,
      scene: o.scene && o.scene.name,
      x: round(e.getX()),
      y: round(e.getY()),
      size: round(e.getSize()),
      layer: Entry.container.getCurrentObjects().indexOf(o),
    };
    const rot = round(e.getRotation());
    const dir = round(e.getDirection());
    if (rot) info.rotation = rot;
    if (dir !== 90) info.direction = dir;
    if (!e.getVisible()) info.visible = false;
    const rm = o.getRotateMethod();
    if (rm && rm !== 'free') info.rotateMethod = rm;
    if (o.getLock && o.getLock()) info.locked = true;
    if (o.objectType === 'textBox') {
      info.text = e.getText();
      info.font = e.getFont && e.getFont();
      const color = e.getColour();
      const bg = e.getBGColour();
      if (color && String(color).toLowerCase() !== '#000000') info.color = color;
      if (bg && String(bg).toLowerCase() !== '#ffffff') info.bgColor = bg;
    } else {
      info.pictures = o.pictures.map((p) => p.name);
      info.currentPicture = o.selectedPicture && o.selectedPicture.name;
      info.width = round(e.getWidth() * e.getScaleX());
      info.height = round(e.getHeight() * e.getScaleY());
    }
    if (o.sounds.length) info.sounds = o.sounds.map((s) => s.name);
    const threads = o.script.getThreads ? o.script.getThreads() : [];
    if (threads.length) {
      info.scriptThreads = threads.length;
      info.scriptBlocks = o.script.getBlockList ? o.script.getBlockList().length : undefined;
    }
    if (opts && opts.scripts === 'blocks') info.script = M.compactScript(o);
    if (opts && opts.scripts === 'python') {
      try {
        info.python = M.pyCode(o);
      } catch (err) {
        info.python = '# (파이썬 변환 불가: ' + err.message + ')';
      }
    }
    return info;
  };
  function round(n) {
    return typeof n === 'number' ? Math.round(n * 100) / 100 : n;
  }

  M.summary = function (opts) {
    opts = opts || {};
    const ws = M.ws();
    const mws = Entry.getMainWS();
    const sel = Entry.playground.object;
    const V = vc();
    // brief: scene → object names and counts only; the rest on request (include: variables, lists, messages, functions, watermark)
    const inc = new Set((Array.isArray(opts.include) ? opts.include : opts.include ? String(opts.include).split(',') : []).map((s) => String(s).trim()));
    const want = (k) => !opts.brief || inc.has(k) || inc.has('all');
    const scList = opts.scene !== undefined && opts.scene !== null && opts.scene !== '' ? [M.findScene(opts.scene)] : scenes();
    const res = {
      projectName: M.projectName(),
      codingMode: mws && mws.getMode && mws.getMode() === Entry.Workspace.MODE_VIMBOARD ? 'python' : 'block',
      engine: Entry.engine.state,
      selectedObject: sel ? sel.name : null,
      currentScene: Entry.scene.selectedScene && Entry.scene.selectedScene.name,
      stage: { width: 480, height: 270, xRange: [-240, 240], yRange: [-135, 135] },
      scenes: scList.map((s) => (opts.brief ? { name: s.name, objects: Entry.container.getSceneObjects(s).map((o) => o.name) } : { id: s.id, name: s.name, objects: Entry.container.getSceneObjects(s).map((o) => M.objectInfo(o, opts)) })),
    };
    if (opts.brief) res.counts = { scenes: scenes().length, objects: allObjects().length, variables: V.variables_.length, lists: V.lists_.length, messages: V.messages_.length, functions: Object.keys(V.functions_).length };
    // compact: global scope, type "variable" and shown-on-stage are the defaults and left out
    const scopeOf = (v) => (v.object_ ? 'local:' + ((M.findObject(v.object_, { optional: true }) || {}).name || v.object_) : undefined);
    const shown = (v) => (v.isVisible ? v.isVisible() : v.visible_);
    if (want('variables'))
      res.variables = V.variables_.map((v) => {
        const r = { name: v.name_, value: v.getValue ? v.getValue() : v.value_ };
        const sc = scopeOf(v);
        if (sc) r.scope = sc;
        if (v.type && v.type !== 'variable') r.type = v.type;
        if (!shown(v)) r.visible = false;
        return r;
      });
    if (want('lists'))
      res.lists = V.lists_.map((v) => {
        const items = (v.array_ || []).map((x) => x.data);
        const r = { name: v.name_, length: items.length, items: items.slice(0, 10) };
        if (items.length > 10) r.items.push(`…(+${items.length - 10}, entry_runtime_state lists=['${v.name_}'])`);
        const sc = scopeOf(v);
        if (sc) r.scope = sc;
        if (!shown(v)) r.visible = false;
        return r;
      });
    if (want('messages')) res.messages = V.messages_.map((m) => m.name);
    if (want('functions')) res.functions = Object.values(V.functions_).map((f) => M.functionInfo(f, opts.scripts === 'blocks'));
    const wm = M.watermarkInfo();
    res.aiWatermark = inc.has('watermark') || inc.has('all') ? wm : { marked: wm.marked };
    if (opts.brief && !inc.size) res.more = "변수·리스트·신호·함수는 include로 요청하세요 (예: include=['variables','lists'])";
    if (sel && Entry.playground.object !== sel) {
      try {
        Entry.container.selectObject(sel.id);
      } catch (e) {}
    }
    return res;
  };

  // ---------------------------------------------------------------- objects
  // Families in Entry's textbox font menu. Any other name leaves the font menu blank in the editor
  // (and falls back to a browser font), so resolve loose spellings ("NanumGothic") to the real family name.
  const FONTS = ['Nanum Gothic', 'Nanum Myeongjo', 'Nanum Barun Pen', 'Nanum Pen Script', 'NanumSquareRound', 'MaruBuri', 'NotoSans', 'D2 Coding', 'yg-jalnan', 'designhouseOTFLight00', 'DungGeunMo', 'UhBeemysen'];
  const fontKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  M.fontFamily = function (name) {
    const f = FONTS.find((x) => fontKey(x) === fontKey(name));
    if (!f) fail(`글꼴 "${name}"는 엔트리 글상자에서 쓸 수 없습니다. 사용 가능: ${FONTS.join(', ')}`);
    return f;
  };
  M.applyObjectProps = async function (o, p) {
    const e = o.entity;
    if (p.name !== undefined) o.setName(String(p.name));
    if (p.picture !== undefined && o.objectType !== 'textBox') {
      const pic = o.pictures.find((x) => x.id === p.picture || x.name === p.picture) || (typeof p.picture === 'number' ? o.pictures[p.picture] : null);
      if (!pic) fail(`모양 "${p.picture}"가 없습니다. 있는 모양: ${o.pictures.map((x) => x.name).join(', ')}`);
      o.selectPicture(pic.id);
      if (Entry.playground.object === o && o.scene === Entry.scene.selectedScene && Entry.playground.selectPicture) {
        try {
          Entry.playground.selectPicture(pic);
        } catch (err) {}
      }
    }
    if (p.x !== undefined) e.setX(Number(p.x));
    if (p.y !== undefined) e.setY(Number(p.y));
    if (p.size !== undefined) e.setSize(Number(p.size));
    if (p.scale !== undefined) {
      e.setScaleX(Number(p.scale));
      e.setScaleY(Number(p.scale));
    }
    if (p.scaleX !== undefined) e.setScaleX(Number(p.scaleX));
    if (p.scaleY !== undefined) e.setScaleY(Number(p.scaleY));
    if (p.width !== undefined && o.objectType === 'textBox') e.setWidth(Number(p.width));
    if (p.height !== undefined && o.objectType === 'textBox') e.setHeight(Number(p.height));
    if (p.rotation !== undefined) e.setRotation(Number(p.rotation));
    if (p.direction !== undefined) e.setDirection(Number(p.direction));
    if (p.visible !== undefined) e.setVisible(!!p.visible);
    if (p.rotateMethod !== undefined) {
      const rm = { free: 'free', all: 'free', vertical: 'vertical', horizontal: 'vertical', leftright: 'vertical', none: 'none' }[String(p.rotateMethod).toLowerCase()] || p.rotateMethod;
      o.setRotateMethod(rm);
    }
    if (p.locked !== undefined) o.setLock(!!p.locked);
    if (o.objectType === 'textBox') {
      if (p.text !== undefined) {
        e.setText(String(p.text));
        o.setText && o.setText(String(p.text));
      }
      if (p.fontSize !== undefined) e.setFontSize(Number(p.fontSize));
      if (p.fontFamily !== undefined) e.setFontType(M.fontFamily(p.fontFamily));
      if (p.bold !== undefined) e.setFontBold(!!p.bold);
      if (p.italic !== undefined) e.setFontItalic(!!p.italic);
      if (p.underline !== undefined) e.setUnderLine(!!p.underline);
      if (p.strike !== undefined) e.setStrike(!!p.strike);
      if (p.color !== undefined) e.setColour(String(p.color));
      if (p.bgColor !== undefined) e.setBGColour(String(p.bgColor));
      if (p.lineBreak !== undefined) e.setLineBreak(!!p.lineBreak);
      // Entry's own constants: TEXT_ALIGN_CENTER = 0, TEXT_ALIGN_LEFT = 1, TEXT_ALIGN_RIGHT = 2
      if (p.textAlign !== undefined) {
        const alignMap = { left: 1, center: 0, right: 2 };
        e.setTextAlign(alignMap[p.textAlign] !== undefined ? alignMap[p.textAlign] : Number(p.textAlign));
      }
    }
    if (p.layer !== undefined) M.setLayer(o, p.layer);
    try {
      o.updateCoordinateView && o.updateCoordinateView();
      o.updateRotationView && o.updateRotationView();
      o.updateThumbnailView && o.updateThumbnailView();
      Entry.playground.object === o && Entry.playground.injectObject && Entry.playground.injectObject(o);
    } catch (err) {}
    Entry.stage.updateObject && Entry.stage.updateObject();
    Entry.stage.update();
    Entry.requestUpdate = true;
  };

  M.updateObject = async function (ref, props) {
    await M.ensureStopped();
    const o = M.findObject(ref);
    const p = props || {};
    // picture / layer changes only work while the object's scene is shown
    const restore = p.picture !== undefined || p.layer !== undefined ? await enterObject(o) : null;
    try {
      await M.applyObjectProps(o, p);
      return M.objectInfo(o);
    } finally {
      if (restore) await restore();
    }
  };

  // Whole script, or a part: thread (index or [from, to]), event (first block type / message name), search
  // (text in the compact JSON or the python). Output larger than maxChars is split into pages (offset).
  M.getScript = function (ref, format, opts) {
    const o = M.findObject(ref);
    opts = opts || {};
    const maxChars = opts.maxChars || 40000;
    const hasThread = opts.thread !== undefined && opts.thread !== null;
    const filtered = hasThread || opts.event || opts.search || opts.offset;
    if (!filtered) {
      const full = format === 'raw' ? JSON.stringify(o.script.toJSON()) : format === 'python' ? M.pyCode(o) : M.compactScript(o);
      if ((typeof full === 'string' ? full : JSON.stringify(full)).length <= maxChars) return full;
    }
    const all = o.script.toJSON().filter((t) => !isCommentThread(t));
    const ctx = { object: o };
    const compactOf = (i) => all[i].map((b) => M.compactBlock(b, ctx));
    const pyOf = (i) => M.pyCode(o, [all[i]]);
    let idx = all.map((t, i) => i);
    if (hasThread) {
      const t = opts.thread;
      if (Array.isArray(t) && t.length === 2) idx = idx.filter((i) => i >= Number(t[0]) && i <= Number(t[1]));
      else idx = idx.filter((i) => i === Number(t));
    }
    if (opts.event) {
      const ev = String(opts.event);
      idx = idx.filter((i) => {
        const h = all[i][0] && M.compactBlock(all[i][0], ctx);
        return h && typeof h === 'object' && (h.type === ev || String(h.type).includes(ev) || (h.params || []).some((p) => String(p) === ev));
      });
    }
    if (opts.search) {
      const q = String(opts.search);
      idx = idx.filter((i) => (format === 'python' ? pyOf(i) : JSON.stringify(compactOf(i))).includes(q));
    }
    const offset = Number(opts.offset) || 0;
    const items = [];
    let size = 0;
    let next = null;
    for (let k = offset; k < idx.length; k++) {
      const i = idx[k];
      const piece = format === 'python' ? pyOf(i) : format === 'raw' ? all[i] : compactOf(i);
      const len = (typeof piece === 'string' ? piece : JSON.stringify(piece)).length;
      if (items.length && size + len > maxChars) {
        next = k;
        break;
      }
      items.push(format === 'python' ? { thread: i, python: piece } : { thread: i, blocks: piece });
      size += len;
    }
    const res = { object: o.name, format: format || 'blocks', totalThreads: all.length, matched: idx.length, shown: items.length, threads: items };
    if (!filtered) res.note = `스크립트가 커서(${maxChars}자 초과) 나눠 보여 줍니다.`;
    if (next !== null) res.nextOffset = next;
    if (next !== null) res.more = `나머지는 같은 조건에 offset=${next}로 이어서 읽으세요. thread/event/search로 좁힐 수도 있습니다.`;
    return res;
  };

  M.setLayer = function (o, layer) {
    const cur = Entry.container.getCurrentObjects();
    const from = cur.indexOf(o);
    if (from < 0) return;
    let to;
    if (layer === 'front' || layer === 'top') to = 0;
    else if (layer === 'back' || layer === 'bottom') to = cur.length - 1;
    else if (layer === 'forward') to = Math.max(0, from - 1);
    else if (layer === 'backward') to = Math.min(cur.length - 1, from + 1);
    else to = Math.max(0, Math.min(cur.length - 1, Number(layer)));
    if (to === from) return;
    Entry.container.moveElement(to, from);
    Entry.container.updateObjectsOrder && Entry.container.updateObjectsOrder();
  };

  M.addObjectModel = async function (model, props, sceneRef) {
    await M.ensureStopped();
    if (sceneRef !== undefined && sceneRef !== null && sceneRef !== '') {
      const sc = M.findScene(sceneRef);
      if (Entry.scene.selectedScene !== sc) Entry.scene.selectScene(sc);
      await sleep(100);
    }
    const before = new Set(allObjects().map((o) => o.id));
    model.id = model.id || hash();
    Entry.container.addObject(model, 0);
    await sleep(150);
    const o = allObjects().find((x) => !before.has(x.id)) || M.findObject(model.id);
    if (props) await M.applyObjectProps(o, props);
    return M.objectInfo(o);
  };

  // Library items (the offline app's resource db). Online, the same files are already on playentry.org by
  // filename, so the item is used as it is (Entry builds /uploads/aa/bb/... urls from the filename).
  const libName = (x) => x.name || (x.label && (x.label.ko || x.label.en)) || '';
  const libPicture = (p) => ({ id: hash(), name: libName(p), filename: p.filename, imageType: p.imageType || 'png', dimension: p.dimension });
  const libSound = (s) => ({ id: hash(), name: libName(s), filename: s.filename, ext: s.ext || '.mp3', duration: s.duration });
  async function importLibrary(kind, items) {
    if (!M.isOnline()) return window.ipcInvoke(kind === 'sound' ? 'importSoundsFromResource' : 'importPicturesFromResource', items);
    return items.map(kind === 'sound' ? libSound : libPicture);
  }

  M.addLibrarySprite = async function (sprite, props, scene) {
    let s;
    if (M.isOnline()) s = { name: libName(sprite), pictures: (sprite.pictures || []).map(libPicture), sounds: (sprite.sounds || []).map(libSound), category: sprite.category || {} };
    else [s] = await window.ipcInvoke('importObjectsFromResource', [sprite]);
    const model = { id: hash(), objectType: 'sprite', sprite: s };
    return M.addObjectModel(model, props, scene);
  };

  // ---------------------------------------------------------------- online upload (playentry.org)
  // The same requests as Entry's own "파일 올리기" tabs (entry-tool popup): POST /rest/picture/upload or
  // /rest/sound/upload with FormData type=user + uploadFile0..9. Entry's server checks every image and leaves
  // out the ones it rejects: those are reported, never retried. A source is {svg} (pictures), {dataUrl},
  // {base64, type|name}, {url} (same-site or CORS-enabled only), a Blob/File, or a string (svg markup / data: url
  // / url), with an optional name.
  const UPLOAD = {
    picture: { label: '그림', types: { png: 'image/png', jpg: 'image/jpeg', bmp: 'image/bmp', svg: 'image/svg+xml' }, maxMB: 5, list: 'png·jpg·bmp·svg' },
    sound: { label: '소리', types: { mp3: 'audio/mpeg' }, maxMB: 10, list: 'mp3' },
  };
  const TYPE_ALIAS = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'audio/mp3': 'audio/mpeg', 'audio/mpeg3': 'audio/mpeg', 'audio/x-mpeg-3': 'audio/mpeg' };
  const b64ToBlob = (b64, type) => {
    const bin = atob(String(b64).replace(/\s+/g, ''));
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type });
  };
  async function uploadSource(kind, img, i) {
    const K = UPLOAD[kind];
    const no = `${K.label} ${i + 1}`;
    const forms = kind === 'picture' ? '{svg}, {dataUrl}, {base64, type}, {url}' : '{base64, name}, {dataUrl}, {url}';
    if (typeof img === 'string') img = kind === 'picture' && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(img) ? { svg: img } : /^data:/i.test(img) ? { dataUrl: img } : { url: img };
    if (!img || typeof img !== 'object') fail(`${no}: ${forms} 중 하나로 주세요.`);
    const extType = (n) => {
      const e = (/\.([a-z0-9]+)$/i.exec(String(n || '')) || [])[1];
      return e ? K.types[e.toLowerCase().replace('jpeg', 'jpg')] : undefined;
    };
    let blob;
    if (img instanceof Blob) blob = img;
    else if (img.svg && kind === 'picture') {
      let s = String(img.svg).trim();
      if (!/<svg[^>]*\sxmlns=/i.test(s)) s = s.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
      blob = new Blob([s], { type: 'image/svg+xml' });
    } else if (img.dataUrl) {
      const m = /^data:([^;,]+)((?:;[^;,]+)*),([\s\S]*)$/i.exec(String(img.dataUrl));
      if (!m) fail(`${no}: dataUrl 형식이 아닙니다 (data:...;base64,...).`);
      blob = /;base64/i.test(m[2]) ? b64ToBlob(m[3], m[1]) : new Blob([decodeURIComponent(m[3])], { type: m[1] });
    } else if (img.base64) {
      blob = b64ToBlob(img.base64, img.type || extType(img.name) || Object.values(K.types)[0]);
    } else if (img.url) {
      let r;
      try {
        r = await fetch(img.url);
      } catch (e) {
        fail(`${no}: ${img.url}을 가져오지 못했습니다. 다른 사이트의 파일은 브라우저 보안(CORS) 때문에 못 가져올 때가 많으니 ${kind === 'picture' ? 'svg나 ' : ''}dataUrl로 주세요.`);
      }
      if (!r.ok) fail(`${no}: ${img.url}을 가져오지 못했습니다 (HTTP ${r.status}).`);
      blob = await r.blob();
    } else fail(`${no}: ${forms} 중 하나로 주세요.`);
    const fromUrl = img.url ? decodeURIComponent(String(img.url).split(/[?#]/)[0].split('/').pop() || '') : '';
    let type = String(blob.type || img.type || '').toLowerCase().split(';')[0];
    type = TYPE_ALIAS[type] || type;
    if (!Object.values(K.types).includes(type)) type = extType(img.name) || extType(fromUrl) || type;
    const ext = Object.keys(K.types).find((k) => K.types[k] === type);
    if (!ext) fail(`${no}: ${type || '알 수 없는 형식'}은 올릴 수 없습니다. 엔트리는 ${K.list}만 받습니다.`);
    if (!blob.size) fail(`${no}: 내용이 비어 있습니다.`);
    if (blob.size > K.maxMB * 1048576) fail(`${no}: ${(blob.size / 1048576).toFixed(1)}MB라 올릴 수 없습니다 (${K.maxMB}MB 이하).`);
    const name = String(img.name || fromUrl || K.label).replace(/\.[a-z0-9]{2,4}$/i, '').trim().slice(0, 50) || K.label;
    return { blob, ext, name };
  }

  // → { items: [picture/sound | null for each source, in order], rejected: [names] }
  async function uploadAll(kind, sources) {
    if (!M.isOnline()) fail(`${UPLOAD[kind].label} 올리기는 온라인 엔트리(playentry.org)에서만 됩니다. 오프라인 앱에서는 파일 경로로 넣으세요.`);
    const list = Array.isArray(sources) ? sources : [sources];
    if (!list.length) fail(`올릴 ${UPLOAD[kind].label}이 없습니다.`);
    const src = [];
    for (let i = 0; i < list.length; i++) src.push(await uploadSource(kind, list[i], i));
    // unique file names, so each answer can be matched to its source even when some are left out
    const used = new Set();
    src.forEach((s, i) => {
      let fn = `${s.name}.${s.ext}`;
      if (used.has(fn)) fn = `${s.name} (${i + 1}).${s.ext}`;
      used.add(fn);
      s.file = new File([s.blob], fn, { type: UPLOAD[kind].types[s.ext] });
    });
    const meta = document.querySelector('meta[name="csrf-token"]');
    const headers = meta && meta.content ? { 'CSRF-Token': meta.content } : {};
    const items = new Array(src.length).fill(null);
    for (let k = 0; k < src.length; k += 10) {
      const chunk = src.slice(k, k + 10);
      const fd = new FormData();
      fd.append('type', 'user');
      chunk.forEach((s, j) => fd.append('uploadFile' + j, s.file));
      let res;
      try {
        res = await fetch(`/rest/${kind}/upload`, { method: 'POST', body: fd, credentials: 'include', headers });
      } catch (e) {
        fail(`${UPLOAD[kind].label}을 엔트리 서버에 올리지 못했습니다: ` + (e && e.message));
      }
      let body = null;
      try {
        body = await res.json();
      } catch (e) {}
      if (!res.ok || !body) fail(`${UPLOAD[kind].label}을 엔트리 서버에 올리지 못했습니다 (HTTP ${res.status}${body && body.message ? ': ' + body.message : ''}).`);
      // pictures answer {uploads:[...], xeye:{request, success}}, sounds answer [...]
      const ups = (Array.isArray(body) ? body : body.uploads || body.result || []).filter((u) => u && u.filename);
      const left = new Set(ups);
      const matched = chunk.map((s) => {
        const fn = s.file.name;
        const base = fn.replace(/\.[^.]+$/, '');
        const u = ups.find((x) => left.has(x) && (x.name === fn || x.name === base || Object.values(x.label || {}).includes(fn)));
        if (u) left.delete(u);
        return u;
      });
      // the server is expected to echo file names; if it did not, fall back to order when nothing is missing
      if (!matched.some(Boolean) && ups.length === chunk.length) ups.forEach((u, j) => (matched[j] = u));
      matched.forEach((u, j) => {
        if (!u) return;
        const s = chunk[j];
        items[k + j] =
          kind === 'picture'
            ? { id: hash(), name: s.name, filename: u.filename, imageType: u.imageType || s.ext, dimension: u.dimension }
            : { id: hash(), name: s.name, filename: u.filename, ext: u.ext || '.mp3', duration: u.duration };
      });
    }
    return { items, rejected: src.filter((s, i) => !items[i]).map((s) => s.name) };
  }
  M.uploadPictures = async (images) => {
    const r = await uploadAll('picture', images);
    return { pictures: r.items, rejected: r.rejected };
  };
  M.uploadSounds = async (sounds) => {
    const r = await uploadAll('sound', sounds);
    return { sounds: r.items, rejected: r.rejected };
  };
  const rejectedNote = (names, kind = 'picture') =>
    kind === 'picture'
      ? `엔트리 서버의 이미지 검사를 통과하지 못해 올라가지 않았습니다: ${names.join(', ')}. 같은 그림을 다시 올리지 말고 다른 그림을 쓰세요.`
      : `엔트리 서버가 받지 않았습니다: ${names.join(', ')}. 같은 파일을 다시 올리지 말고 사용자에게 알려 주세요.`;

  // online: upload the images, then add one object with them as its pictures (the first one shown)
  M.addPictureObject = async function (images, name, props, scene) {
    const up = await M.uploadPictures(images);
    const pics = up.pictures.filter(Boolean);
    if (!pics.length) fail(rejectedNote(up.rejected));
    const model = { id: hash(), objectType: 'sprite', sprite: { name: name || pics[0].name, pictures: pics, sounds: [], category: {} } };
    const info = await M.addObjectModel(model, props, scene);
    if (up.rejected.length) info.rejected = rejectedNote(up.rejected);
    return info;
  };

  M.addImageObject = async function (paths, name, props, scene) {
    M.needOffline('내 컴퓨터 이미지 파일 올리기');
    const pics = await window.ipcInvoke('importPictures', paths);
    if (!pics || !pics.length) fail('이미지를 가져오지 못했습니다: ' + paths.join(', '));
    pics.forEach((p) => {
      p.id = hash();
      if (p.fileurl) p.fileurl = p.fileurl.replace(/\\/g, '/');
    });
    const model = { id: hash(), objectType: 'sprite', sprite: { name: name || pics[0].name, pictures: pics, sounds: [], category: {} } };
    return M.addObjectModel(model, props, scene);
  };

  M.addTextBox = async function (t, props, scene) {
    const text = t.text !== undefined ? String(t.text) : '텍스트';
    const model = {
      id: hash(),
      name: t.name || text.slice(0, 20) || '글상자',
      text,
      options: {
        font: t.font || `${t.fontSize || 20}px ${M.fontFamily(t.fontFamily || 'Nanum Gothic')}`,
        bold: !!t.bold,
        underLine: !!t.underline,
        italic: !!t.italic,
        strike: !!t.strike,
        colour: t.color || '#000000',
        background: t.bgColor || '#ffffff',
        lineBreak: !!t.lineBreak,
      },
      objectType: 'textBox',
      sprite: { sounds: [], pictures: [] },
    };
    return M.addObjectModel(model, props, scene);
  };

  M.addEmptyObject = async function (name, props, scene) {
    const model = {
      id: hash(),
      objectType: 'sprite',
      sprite: { name: name || '새 오브젝트', pictures: [{ id: hash(), dimension: { width: 960, height: 540 }, fileurl: Entry.mediaFilePath + '_1x1.png', name: '새 모양', type: '_system_' }], sounds: [], category: { main: 'new' } },
    };
    return M.addObjectModel(model, props, scene);
  };

  // Entry renumbers names that end in a digit ("proc2" → "proc1"). Give back the requested name when no
  // other item of the object uses it; otherwise report the name Entry chose.
  function keepNames(arr, wanted, renamed) {
    wanted.forEach(([id, name]) => {
      const it = arr.find((x) => x.id === id);
      if (!it || it.name === name) return;
      if (!arr.some((x) => x !== it && x.name === name)) it.name = name;
      else renamed.push({ requested: name, name: it.name });
    });
  }

  M.addPictures = async function (object, { library, files, images }) {
    await M.ensureStopped();
    const o = M.findObject(object);
    // upload first (online only): nothing is added to the object when the upload itself fails
    const up = images && images.length ? await M.uploadPictures(images) : null;
    if (up && !up.pictures.some(Boolean) && !(library && library.length)) fail(rejectedNote(up.rejected));
    return withObject(o, '모양 추가', async () => {
      const prevPic = o.selectedPicture && o.selectedPicture.id;
      const added = [];
      const wanted = [];
      let pics = [];
      if (files && files.length) M.needOffline('내 컴퓨터 그림 파일 올리기');
      if (library && library.length) pics = pics.concat(await importLibrary('picture', library));
      if (up) pics = pics.concat(up.pictures.filter(Boolean));
      if (files && files.length) pics = pics.concat(await window.ipcInvoke('importPictures', files));
      pics.forEach((p) => {
        p.id = hash();
        if (p.fileurl) p.fileurl = p.fileurl.replace(/\\/g, '/');
        wanted.push([p.id, p.name]);
        // isNew=false keeps our id (true makes Entry drop it and pick a new one)
        Entry.playground.addPicture(p, false);
        added.push(p.name);
      });
      await sleep(100);
      const renamed = [];
      keepNames(o.pictures, wanted, renamed);
      if (prevPic && o.selectedPicture && o.selectedPicture.id !== prevPic) {
        try {
          o.selectPicture(prevPic);
        } catch (e) {}
      }
      try {
        Entry.playground.injectObject(o);
      } catch (e) {}
      const res = { object: o.name, added, pictures: o.pictures.map((p) => p.name), currentPicture: o.selectedPicture && o.selectedPicture.name };
      if (renamed.length) res.renamed = renamed;
      if (up && up.rejected.length) res.rejected = rejectedNote(up.rejected);
      return res;
    });
  };

  M.addSounds = async function (object, { library, files, mp3 }) {
    await M.ensureStopped();
    const o = M.findObject(object);
    // online mp3 uploads ({base64, name} / {dataUrl} / {url}): upload first, nothing is added if it fails
    const up = mp3 && mp3.length ? await M.uploadSounds(mp3) : null;
    if (up && !up.sounds.some(Boolean) && !(library && library.length)) fail(rejectedNote(up.rejected, 'sound'));
    return withObject(o, '소리 추가', async () => {
      const added = [];
      const wanted = [];
      let sounds = [];
      if (files && files.length) M.needOffline('내 컴퓨터 소리 파일 올리기');
      if (library && library.length) sounds = sounds.concat(await importLibrary('sound', library));
      if (up) sounds = sounds.concat(up.sounds.filter(Boolean));
      if (files && files.length) sounds = sounds.concat(await window.ipcInvoke('importSounds', files));
      for (const s of sounds) {
        s.id = hash();
        if (s.fileurl) s.fileurl = s.fileurl.replace(/\\/g, '/');
        try {
          // preload into createjs (same as the app's own sound popup)
          const path = s.fileurl || (Entry.getSoundPath ? Entry.getSoundPath(s) : Entry.defaultPath + '/uploads/' + s.filename + (s.ext || '.mp3'));
          createjs.Sound.registerSound(path, s.id, 1);
        } catch (e) {}
        wanted.push([s.id, s.name]);
        Entry.playground.addSound(s, true);
        added.push(s.name);
      }
      await sleep(100);
      const renamed = [];
      keepNames(o.sounds, wanted, renamed);
      try {
        Entry.playground.injectObject(o);
      } catch (e) {}
      const res = { object: o.name, added, sounds: o.sounds.map((p) => p.name) };
      if (renamed.length) res.renamed = renamed;
      if (up && up.rejected.length) res.rejected = rejectedNote(up.rejected, 'sound');
      return res;
    });
  };

  // ids of this object's script blocks that point at a picture / sound id
  const scriptMentions = (o, id) => {
    try {
      return JSON.stringify(o.script.toJSON()).split('"' + id + '"').length - 1;
    } catch (e) {
      return 0;
    }
  };

  M.removeAsset = async function (object, kind, ref) {
    await M.ensureStopped();
    const o = M.findObject(object);
    const arr = kind === 'sound' ? o.sounds : o.pictures;
    const it = arr.find((x) => x.id === ref || x.name === ref);
    if (!it) fail(`${kind === 'sound' ? '소리' : '모양'} "${ref}"가 없습니다. 있는 ${kind === 'sound' ? '소리' : '모양'}: ${arr.map((x) => x.name).join(', ')}`);
    if (kind !== 'sound' && o.pictures.length <= 1) fail('마지막 모양은 삭제할 수 없습니다.');
    const used = scriptMentions(o, it.id);
    return withObject(o, (kind === 'sound' ? '소리' : '모양') + ' 삭제', async () => {
      if (kind === 'sound') o.removeSound(it.id);
      else o.removePicture(it.id);
      try {
        Entry.playground.injectObject(o);
      } catch (e) {}
      const res = { object: o.name, removed: it.name, pictures: o.pictures.map((p) => p.name), sounds: o.sounds.map((s) => s.name) };
      if (used) res.warning = `이 ${kind === 'sound' ? '소리를' : '모양을'} 가리키던 블록 ${used}곳이 이제 아무것도 가리키지 않습니다. 파일만 바꾸려면 replace_${kind}를 쓰세요 (ID 유지). check_refs로 확인할 수 있습니다.`;
      return res;
    });
  };

  // Swap the file of existing pictures / sounds while keeping id and name, so blocks keep pointing at them.
  M.replaceAssets = async function (object, kind, items) {
    // online: items are {ref, image} (pictures) or {ref, mp3} (sounds), uploaded to playentry.org first
    const online = M.isOnline();
    await M.ensureStopped();
    const o = M.findObject(object);
    const isSound = kind === 'sound';
    const label = isSound ? '소리' : '모양';
    const arr = isSound ? o.sounds : o.pictures;
    if (!Array.isArray(items) || !items.length) fail('바꿀 항목(name + file)이 없습니다.');
    const targets = items.map((it) => {
      const t = arr.find((x) => x.id === it.ref) || arr.find((x) => x.name === it.ref);
      if (!t) fail(`${label} "${it.ref}"가 "${o.name}"에 없습니다. 있는 ${label}: ${arr.map((x) => x.name).join(', ')}`);
      return t;
    });
    let got = null;
    if (online) {
      const key = isSound ? 'mp3' : 'image';
      if (items.some((it) => !it[key])) fail(`온라인에서 ${label}을 바꿀 때는 항목마다 ${key}가 필요합니다 ({ref, ${key}}).`);
      const up = isSound ? await M.uploadSounds(items.map((it) => it.mp3)) : await M.uploadPictures(items.map((it) => it.image));
      // replace all or nothing, so a rejected file never leaves the object half changed
      if (up.rejected.length) fail(rejectedNote(up.rejected, kind) + ` 아무 ${label}도 바꾸지 않았습니다.`);
      got = isSound ? up.sounds : up.pictures;
    }
    return withObject(o, label + ' 교체', async () => {
      if (!got) got = await window.ipcInvoke(isSound ? 'importSounds' : 'importPictures', items.map((it) => it.file));
      if (!got || got.length !== items.length) fail(`파일을 가져오지 못했습니다 (${(got || []).length}/${items.length}).`);
      const replaced = [];
      got.forEach((n, i) => {
        const t = targets[i];
        const url = String(n.fileurl || '').replace(/\\/g, '/');
        if (isSound) {
          t.filename = n.filename;
          t.ext = n.ext;
          // online uploads have no fileurl/path: Entry.initSound builds /uploads/aa/bb/<filename>.mp3
          if (url) t.fileurl = url;
          else delete t.fileurl;
          if (n.path !== undefined) t.path = n.path;
          else if (online) delete t.path;
          t.duration = n.duration;
          // load the new file under the same id (as Entry does when a sound is added)
          try {
            if (t.duration) Entry.initSound(t);
            else createjs.Sound.registerSound(url || n.path, t.id, 1);
          } catch (e) {}
          replaced.push({ name: t.name, id: t.id, duration: t.duration });
        } else {
          t.filename = n.filename;
          // online uploads have no fileurl: Entry builds /uploads/aa/bb/image/<filename>.<type> from the filename
          if (url) t.fileurl = url;
          else delete t.fileurl;
          ['extension', 'imageType', 'dimension'].forEach((k) => {
            if (n[k] !== undefined) t[k] = n[k];
          });
          delete t.thumbUrl;
          [o.entity].concat(o.clonedEntities || []).forEach((e) => {
            if (e && e.picture && e.picture.id === t.id) e.setImage(t);
          });
          replaced.push({ name: t.name, id: t.id, size: t.dimension ? [t.dimension.width, t.dimension.height] : undefined });
        }
      });
      try {
        o.updateThumbnailView && o.updateThumbnailView();
        Entry.playground.injectObject(o);
      } catch (e) {}
      Entry.requestUpdate = true;
      Entry.stage.update && Entry.stage.update();
      return { object: o.name, kind, replaced, note: 'ID와 이름을 그대로 두고 파일만 바꿨습니다. 이 ' + (isSound ? '소리를' : '모양을') + ' 가리키는 블록은 그대로 동작합니다.' };
    });
  };

  // Blocks whose dropdown points at something that does not exist (deleted picture / sound / variable / list /
  // message / scene / object, or a removed function), and variables used outside their own object.
  const REF_MENUS = { pictures: 'picture', sounds: 'sound', messages: 'message', scenes: 'scene', variables: 'variable', variablesWithSystem: 'variable', variablesWithoutSystem: 'variable', lists: 'list', sprites: 'object', spritesWithMouse: 'object', spritesWithSelf: 'object', collision: 'object', clone: 'object', allSprites: 'object', textBoxWithSelf: 'object' };
  M.checkRefs = function (object) {
    const V = vc();
    const objs = object ? [M.findObject(object)] : allObjects();
    const ids = { message: new Set(V.messages_.map((m) => m.id)), scene: new Set(scenes().map((s) => s.id)), object: new Set(allObjects().map((o) => o.id)) };
    const vars = new Map(V.variables_.map((v) => [v.id_, v]));
    const lists = new Map(V.lists_.map((v) => [v.id_, v]));
    const problems = [];
    let checked = 0;
    const walk = (x, where, o) => {
      if (Array.isArray(x)) return x.forEach((y) => walk(y, where, o));
      if (!x || typeof x !== 'object' || typeof x.type !== 'string' || x.type === 'comment') return;
      const schema = Entry.block[x.type];
      if (/^func_/.test(x.type) && !V.functions_[x.type.slice(5)]) problems.push({ where, block: x.type, problem: '지워진 함수를 부릅니다' });
      ((schema && schema.params) || []).forEach((ps, i) => {
        if (!ps || ps.type !== 'DropdownDynamic') return;
        const kind = REF_MENUS[typeof ps.menuName === 'string' ? ps.menuName : ''];
        if (!kind) return;
        if ((kind === 'picture' || kind === 'sound') && !o) return; // inside a function: depends on the caller
        checked++;
        const v = (x.params || [])[i];
        const sv = v === null || v === undefined ? '' : String(v);
        let problem = null;
        if (!sv) problem = '비어 있음';
        else if (kind === 'picture') problem = o.pictures.some((p) => p.id === sv) ? null : '없는 모양';
        else if (kind === 'sound') problem = o.sounds.some((p) => p.id === sv) ? null : '없는 소리';
        else if (kind === 'variable' || kind === 'list') {
          const d = (kind === 'variable' ? vars : lists).get(sv);
          if (!d) problem = kind === 'variable' ? '없는 변수' : '없는 리스트';
          else if (d.object_ && o && d.object_ !== o.id) problem = `다른 오브젝트("${(M.findObject(d.object_, { optional: true }) || {}).name}")의 지역 ${kind === 'variable' ? '변수' : '리스트'}`;
        } else if (kind === 'object') problem = DYN_SPECIAL.has(sv) || ids.object.has(sv) ? null : '없는 오브젝트';
        else problem = ids[kind].has(sv) ? null : kind === 'message' ? '없는 신호' : '없는 장면';
        if (problem) problems.push({ where, block: x.type, value: sv || null, problem });
      });
      (x.params || []).forEach((p) => {
        if (p && typeof p === 'object') walk(p, where, o);
      });
      (x.statements || []).forEach((s) => walk(s, where, o));
    };
    objs.forEach((o) => {
      let json = [];
      try {
        json = o.script.toJSON();
      } catch (e) {}
      json.filter((t) => !isCommentThread(t)).forEach((t, k) => walk(t, `${o.name} / 스레드 ${k}`, o));
    });
    if (!object) {
      Object.values(V.functions_).forEach((f) => {
        let json = [];
        try {
          json = f.content.toJSON();
        } catch (e) {}
        walk(json, '함수 ' + funcName(f), null);
      });
    }
    return { ok: problems.length === 0, checkedRefs: checked, problems: problems.slice(0, 200), totalProblems: problems.length };
  };

  // Where is a variable / list / signal / function / picture / sound / object / scene used?
  const USAGE_KINDS = ['variable', 'list', 'message', 'function', 'picture', 'sound', 'object', 'scene'];
  M.findUsage = function (name, kind) {
    const V = vc();
    if (kind === 'signal') kind = 'message';
    if (kind && !USAGE_KINDS.includes(kind)) fail(`kind는 ${USAGE_KINDS.join(', ')} 중 하나입니다.`);
    const want = (k) => !kind || kind === k;
    const n = String(name);
    const targets = new Map(); // id (or func_<id>) -> {kind, name, owner}
    const ownerName = (id) => (id ? (M.findObject(id, { optional: true }) || {}).name : undefined);
    if (want('variable')) V.variables_.filter((v) => v.name_ === n).forEach((v) => targets.set(v.id_, { kind: 'variable', name: v.name_, owner: ownerName(v.object_) }));
    if (want('list')) V.lists_.filter((v) => v.name_ === n).forEach((v) => targets.set(v.id_, { kind: 'list', name: v.name_, owner: ownerName(v.object_) }));
    if (want('message')) V.messages_.filter((m) => m.name === n).forEach((m) => targets.set(m.id, { kind: 'message', name: m.name }));
    if (want('function')) Object.values(V.functions_).filter((f) => funcName(f) === n).forEach((f) => targets.set('func_' + f.id, { kind: 'function', name: n }));
    allObjects().forEach((o) => {
      if (want('object') && o.name === n) targets.set(o.id, { kind: 'object', name: o.name });
      if (want('picture')) o.pictures.filter((p) => p.name === n).forEach((p) => targets.set(p.id, { kind: 'picture', name: p.name, owner: o.name }));
      if (want('sound')) o.sounds.filter((s) => s.name === n).forEach((s) => targets.set(s.id, { kind: 'sound', name: s.name, owner: o.name }));
    });
    if (want('scene')) scenes().filter((s) => s.name === n).forEach((s) => targets.set(s.id, { kind: 'scene', name: s.name }));
    if (!targets.size) fail(`"${n}"${kind ? `(${kind})` : ''}를 찾지 못했습니다. 이름을 확인하세요.`);
    const uses = [];
    const count = new Map();
    const hit = (t, where, block, parent) => {
      count.set(t, (count.get(t) || 0) + 1);
      const u = Object.assign({ kind: targets.get(t).kind }, where, { block });
      // a dropdown-only reporter (get_sounds, get_pictures ...) inside another block: name the outer block too
      if (parent && /^get_/.test(block)) u.in = parent;
      if (uses.length < 300) uses.push(u);
    };
    const walk = (x, where, parent) => {
      if (Array.isArray(x)) return x.forEach((y) => walk(y, where, parent));
      if (!x || typeof x !== 'object' || typeof x.type !== 'string' || x.type === 'comment') return;
      if (targets.has(x.type)) hit(x.type, where, 'call');
      const schema = Entry.block[x.type];
      ((schema && schema.params) || []).forEach((ps, i) => {
        if (!ps || ps.type !== 'DropdownDynamic') return;
        const v = (x.params || [])[i];
        if (v !== null && v !== undefined && targets.has(String(v))) hit(String(v), where, x.type, parent);
      });
      (x.params || []).forEach((p) => {
        if (p && typeof p === 'object') walk(p, where, x.type);
      });
      (x.statements || []).forEach((s) => walk(s, where));
    };
    allObjects().forEach((o) => {
      let json = [];
      try {
        json = o.script.toJSON();
      } catch (e) {}
      json.filter((t) => !isCommentThread(t)).forEach((t, k) => walk(t, { object: o.name, thread: k }));
    });
    Object.values(V.functions_).forEach((f) => {
      let json = [];
      try {
        json = f.content.toJSON();
      } catch (e) {}
      walk(json, { function: funcName(f) });
    });
    const found = [...targets.entries()].map(([id, t]) => Object.assign({}, t, { id: id.replace(/^func_/, ''), uses: count.get(id) || 0 }));
    const res = { name: n, found, total: [...count.values()].reduce((a, b) => a + b, 0), uses };
    if (res.total > uses.length) res.note = `처음 ${uses.length}곳만 보여 줍니다.`;
    if (!res.total) res.note = '쓰는 블록이 없습니다.';
    return res;
  };

  // Variables / lists / messages / functions nothing uses, variables and lists that are only written
  // (never read), messages only sent or only received, functions never called. One pass over all code.
  const WRITE_BLOCKS = new Set(['set_variable', 'change_variable', 'add_value_to_list', 'remove_value_from_list', 'insert_value_to_list', 'change_value_list_index']);
  const SHOW_BLOCKS = new Set(['show_variable', 'hide_variable', 'show_list', 'hide_list']);
  M.unusedData = function () {
    const V = vc();
    const ownerName = (id) => (id ? (M.findObject(id, { optional: true }) || {}).name : undefined);
    const tally = new Map(); // id -> {read, write, show, send, receive, call}
    const t = (id) => tally.get(id) || (tally.set(id, { read: 0, write: 0, show: 0, send: 0, receive: 0, call: 0 }), tally.get(id));
    const msgIds = new Set(V.messages_.map((m) => m.id));
    const dataIds = new Set([...V.variables_, ...V.lists_].map((v) => v.id_));
    const walk = (x) => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object' || typeof x.type !== 'string' || x.type === 'comment') return;
      if (/^func_/.test(x.type)) t(x.type.slice(5)).call++;
      const schema = Entry.block[x.type];
      ((schema && schema.params) || []).forEach((ps, i) => {
        if (!ps || ps.type !== 'DropdownDynamic') return;
        const v = String((x.params || [])[i]);
        if (dataIds.has(v)) {
          const c = t(v);
          if (WRITE_BLOCKS.has(x.type)) c.write++;
          else if (SHOW_BLOCKS.has(x.type)) c.show++;
          else c.read++;
        } else if (msgIds.has(v)) {
          const c = t(v);
          if (x.type === 'when_message_cast') c.receive++;
          else c.send++;
        }
      });
      (x.params || []).forEach((p) => p && typeof p === 'object' && walk(p));
      (x.statements || []).forEach(walk);
    };
    allObjects().forEach((o) => {
      try {
        o.script.toJSON().filter((th) => !isCommentThread(th)).forEach(walk);
      } catch (e) {}
    });
    Object.values(V.functions_).forEach((f) => {
      try {
        walk(f.content.toJSON());
      } catch (e) {}
    });
    const label = (v) => (v.object_ ? `${ownerName(v.object_)}.${v.name_}` : v.name_);
    const get = (id) => tally.get(id) || { read: 0, write: 0, show: 0, send: 0, receive: 0, call: 0 };
    const res = { unusedVariables: [], writeOnlyVariables: [], unusedLists: [], writeOnlyLists: [], shownOnly: [], unusedMessages: [], sendOnlyMessages: [], receiveOnlyMessages: [], uncalledFunctions: [] };
    V.variables_.forEach((v) => {
      if (v.name_ === WM.varName) return; // the AI notice variable stays (protected)
      const c = get(v.id_);
      const shown = v.isVisible && v.isVisible();
      // code never touches it but it is on the stage: a fixed value on purpose, or a leftover
      if (!c.read && !c.write && !c.show) res[shown ? 'shownOnly' : 'unusedVariables'].push(label(v));
      else if (!c.read && !shown) res.writeOnlyVariables.push(label(v));
    });
    V.lists_.forEach((v) => {
      const c = get(v.id_);
      const shown = v.isVisible && v.isVisible();
      if (!c.read && !c.write && !c.show) res[shown ? 'shownOnly' : 'unusedLists'].push(label(v) + (shown ? ' (리스트)' : ''));
      else if (!c.read && !shown) res.writeOnlyLists.push(label(v));
    });
    V.messages_.forEach((m) => {
      const c = get(m.id);
      if (!c.send && !c.receive) res.unusedMessages.push(m.name);
      else if (!c.receive) res.sendOnlyMessages.push(m.name);
      else if (!c.send) res.receiveOnlyMessages.push(m.name);
    });
    Object.values(V.functions_).forEach((f) => {
      if (!get(f.id).call) res.uncalledFunctions.push(funcName(f));
    });
    Object.keys(res).forEach((k) => {
      if (!res[k].length) delete res[k];
    });
    res.checked = { variables: V.variables_.length, lists: V.lists_.length, messages: V.messages_.length, functions: Object.keys(V.functions_).length };
    if (Object.keys(res).length === 1) res.note = '안 쓰는 것이 없습니다.';
    else res.note = `${res.shownOnly ? 'shownOnly = 코드에서는 안 쓰고 무대에 보이기만 하는 것(일부러 둔 표시인지 확인). ' : ''}지우기 전에 entry_find_usage {name}로 확인하세요. ${WM.varName}(AI 사용 표시) 변수는 지우지 않는 것이라 목록에서 뺐습니다.`;
    return res;
  };

  // the whole script of an object, for a backup before it is replaced
  M.scriptBackup = function (ref) {
    const o = M.findObject(ref);
    const threads = o.script.toJSON().filter((t) => !isMemoThread(t));
    let project;
    try {
      const ws = M.ws();
      project = M.projectName();
    } catch (e) {}
    return { id: o.id, name: o.name, project: project || '', threads, blocks: countBlocks([].concat(...threads)) };
  };
  M.loadRawScript = async function (ref, threads) {
    await M.ensureStopped();
    const o = M.findObject(ref);
    if (!Array.isArray(threads)) fail('백업 파일의 형식이 맞지 않습니다.');
    o.script.load(threads);
    M.ensureWatermarkVar();
    await M.refreshBoard(o);
    const refs = M.checkRefs(o.id);
    const res = { object: o.name, threads: threads.length };
    if (!refs.ok) res.brokenRefs = refs.problems.slice(0, 20);
    return res;
  };

  M.renameAsset = function (object, kind, ref, newName) {
    const o = M.findObject(object);
    const arr = kind === 'sound' ? o.sounds : o.pictures;
    const it = arr.find((x) => x.id === ref || x.name === ref);
    if (!it) fail(`${kind === 'sound' ? '소리' : '모양'} "${ref}"가 없습니다.`);
    it.name = String(newName);
    Entry.playground.object === o && Entry.playground.injectObject(o);
    return { object: o.name, pictures: o.pictures.map((p) => p.name), sounds: o.sounds.map((s) => s.name) };
  };

  M.removeObject = async function (ref) {
    await M.ensureStopped();
    const o = M.findObject(ref);
    Entry.container.removeObject(o);
    return { removed: o.name };
  };

  M.cloneObject = async function (ref, newName, targetSceneId) {
    await M.ensureStopped();
    const o = M.findObject(ref);
    const json = o.toJSON();
    json.id = hash();
    json.name = newName || o.name;
    if (json.sprite) {
      json.sprite.pictures = (json.sprite.pictures || []).map((p) => Object.assign({}, p, { id: hash() }));
      json.sprite.sounds = (json.sprite.sounds || []).map((p) => Object.assign({}, p, { id: hash() }));
    }
    // remap picture/sound ids inside script
    let script = typeof json.script === 'string' ? json.script : JSON.stringify(json.script);
    (o.pictures || []).forEach((p, i) => (script = script.split(p.id).join(json.sprite.pictures[i].id)));
    (o.sounds || []).forEach((s, i) => (script = script.split(s.id).join(json.sprite.sounds[i].id)));
    json.script = script;
    const pid = json.selectedPictureId;
    const pidx = o.pictures.findIndex((p) => p.id === pid);
    if (pidx >= 0) json.selectedPictureId = json.sprite.pictures[pidx].id;
    return M.addObjectModel(json, null, targetSceneId || (o.scene && o.scene.id));
  };

  M.cloneScene = async function (ref, name, index) {
    await M.ensureStopped();
    const src = M.findScene(ref);
    const objs = allObjects().filter((o) => o.scene && o.scene.id === src.id);
    const ns = Entry.scene.addScene(undefined, index);
    if (name) renameScene(ns, name);
    const cloned = [];
    for (const o of objs) {
      const info = await M.cloneObject(o, undefined, ns.id);
      cloned.push({ id: info.id, name: info.name });
    }
    return { id: ns.id, name: ns.name, from: src.name, clonedObjects: cloned, scenes: scenes().map((x) => x.name) };
  };

  // ---------------------------------------------------------------- scenes
  M.sceneOp = async function ({ action, scene, name, index }) {
    await M.ensureStopped();
    if (action === 'add') {
      const s = Entry.scene.addScene(undefined, index);
      if (name) renameScene(s, name);
      return { id: s.id, name: s.name, scenes: scenes().map((x) => x.name) };
    }
    if (action === 'duplicate') return M.cloneScene(scene, name, index);
    const s = M.findScene(scene);
    if (action === 'rename') {
      renameScene(s, name);
      return { id: s.id, name: s.name };
    }
    if (action === 'select') {
      Entry.scene.selectScene(s);
      return { selected: s.name };
    }
    if (action === 'delete') {
      Entry.scene.removeScene(s);
      return { scenes: scenes().map((x) => x.name) };
    }
    if (action === 'move') {
      const arr = scenes();
      const from = arr.indexOf(s);
      Entry.scene.moveScene ? Entry.scene.moveScene(from, index) : null;
      return { scenes: scenes().map((x) => x.name) };
    }
    fail('알 수 없는 action: ' + action);
  };
  function renameScene(s, name) {
    s.name = String(name);
    try {
      if (s.inputWrapper) s.inputWrapper.value = s.name;
      if (s.view) {
        const inp = s.view.querySelector && s.view.querySelector('input');
        if (inp) inp.value = s.name;
      }
      Entry.scene.updateView && Entry.scene.updateView();
    } catch (e) {}
  }

  // ---------------------------------------------------------------- data (variables / lists / messages)
  // answer an "ask and wait" block directly (typing into the canvas input needs focus, which CDP key events don't give)
  M.submitAnswer = function ({ text, submit }) {
    const f = Entry.stage && Entry.stage.inputField;
    if (!f || f._isHidden !== false) return { answered: false, waiting: false, note: '묻고 기다리기 블록이 대답을 기다리고 있지 않습니다.' };
    f.value(String(text));
    if (submit !== false) Entry.dispatchEvent('canvasInputComplete');
    Entry.requestUpdate = true;
    return { answered: submit !== false, waiting: f._isHidden === false };
  };

  // ---------------------------------------------------------------- saved values guard
  // M._base = variable / list values as the work should be saved: taken when a project is opened / created /
  // saved, and updated by entry_data. Values that differ at save time were most likely left over from tests.
  function valueSnapshot() {
    const s = { vars: {}, lists: {} };
    vc().variables_.forEach((v) => {
      if (v.name_ !== WM.varName) s.vars[v.id_] = v.getValue ? v.getValue() : v.value_;
    });
    vc().lists_.forEach((l) => (s.lists[l.id_] = (l.array_ || []).map((d) => d.data)));
    return s;
  }
  const dataLabel = (v) => (v.object_ ? `${(M.findObject(v.object_, { optional: true }) || {}).name}.${v.name_}` : v.name_);
  const short = (a) => (Array.isArray(a) && a.length > 8 ? `[${a.length}개] ` + JSON.stringify(a.slice(0, 5)).slice(0, 120) + '…' : a);
  function diffValues(base) {
    if (!base) return [];
    const out = [];
    vc().variables_.forEach((v) => {
      if (!Object.prototype.hasOwnProperty.call(base.vars, v.id_)) return;
      const cur = v.getValue ? v.getValue() : v.value_;
      if (String(cur) !== String(base.vars[v.id_])) out.push({ id: v.id_, kind: 'variable', name: dataLabel(v), now: cur, before: base.vars[v.id_] });
    });
    vc().lists_.forEach((l) => {
      if (!Object.prototype.hasOwnProperty.call(base.lists, l.id_)) return;
      const cur = (l.array_ || []).map((d) => d.data);
      if (JSON.stringify(cur.map(String)) !== JSON.stringify(base.lists[l.id_].map(String))) out.push({ id: l.id_, kind: 'list', name: dataLabel(l), now: short(cur), before: short(base.lists[l.id_]) });
    });
    return out;
  }
  function applyValues(base, diffs) {
    diffs.forEach((d) => {
      if (d.kind === 'variable') {
        const v = vc().variables_.find((x) => x.id_ === d.id);
        if (!v) return;
        if (v.isRealTime_ || v.isCloud_) v.value_ = base.vars[d.id];
        else v.setValue(base.vars[d.id]);
        v.updateView && v.updateView();
      } else {
        const l = vc().lists_.find((x) => x.id_ === d.id);
        if (!l) return;
        l.array_ = base.lists[d.id].map((x) => ({ data: x }));
        l.updateView && l.updateView();
      }
    });
    Entry.requestUpdate = true;
  }
  const publicDiff = (diffs) => diffs.map((d) => ({ name: d.name, kind: d.kind, now: d.now, saved: d.before }));
  M.resetBaseline = function () {
    M._base = valueSnapshot();
    M._runSnap = null;
  };
  function baselineSet(v, isList) {
    if (!M._base || !v) return;
    if (isList) M._base.lists[v.id_] = (v.array_ || []).map((d) => d.data);
    else M._base.vars[v.id_] = v.getValue ? v.getValue() : v.value_;
  }

  // entry_data changes are deliberate: they move the saved-value baseline too
  M.dataOp = async function (args) {
    const r = await dataOpInner(args);
    try {
      if ((args.kind === 'variable' || args.kind === 'list' || args.kind === 'slide') && (args.action === 'add' || args.action === 'set')) {
        const isList = args.kind === 'list';
        baselineSet(findVariable(r && r.id ? r.id : args.name, isList ? 'list' : 'variable'), isList);
      }
    } catch (e) {}
    return r;
  };
  async function dataOpInner({ action, kind, name, newName, value, items, scope, visible, x, y, width, height, isCloud, isRealTime }) {
    await M.ensureStopped();
    const V = vc();
    if (kind === 'message') {
      if (action === 'add') {
        const ex = findMessage(name);
        if (ex) return { exists: true, name: ex.name, id: ex.id };
        const m = { id: hash(), name: String(name) };
        V.appendMessages([m]);
        V.updateList();
        return { name: m.name, id: m.id };
      }
      const m = findMessage(name);
      if (!m) fail(`신호 "${name}"가 없습니다.`);
      if (action === 'rename') {
        V.changeMessageName(m, String(newName));
        return { name: m.name };
      }
      if (action === 'delete') {
        V.removeMessage(m);
        return { deleted: name };
      }
      fail('message에 지원하지 않는 action: ' + action);
    }
    const isList = kind === 'list';
    let objectId = null;
    if (scope && scope !== 'global') {
      const o = M.findObject(scope);
      objectId = o.id;
    }
    if (isRealTime && objectId) fail('실시간 변수/리스트는 전역(global)으로만 만들 수 있습니다.');
    if (isRealTime && isCloud) fail('실시간(real_time)과 공유(is_cloud)는 함께 쓸 수 없습니다. 하나만 고르세요.');
    const RT_NOTE = '실시간 변수는 엔트리 서버에 값을 저장합니다. 오프라인 앱에서는 서버에 연결되지 않아 실행 중에 값이 바뀌지 않으니(처음 값 그대로), 이 부분은 엔트리 웹에 올려서 확인하세요.';
    if (action === 'add') {
      const exist = findVariable(name, isList ? 'list' : 'variable', objectId ? M.findObject(objectId) : null);
      if (exist && (exist.object_ || null) === objectId) {
        // update instead of duplicate
        return M.dataOp({ action: 'set', kind, name, value, items, scope, visible, x, y, width, height });
      }
      const model = { name: String(name), id: hash(), variableType: isList ? 'list' : kind === 'slide' ? 'slide' : 'variable', value: value !== undefined ? value : 0, visible: visible !== undefined ? !!visible : true, object: objectId, isCloud: !!isCloud, isRealTime: !!isRealTime };
      if (x !== undefined) model.x = Number(x);
      if (y !== undefined) model.y = -Number(y); // Entry's variable views use y-down screen coords
      if (isList) {
        model.array = (items || []).map((d) => ({ data: d }));
        if (width !== undefined) model.width = width;
        if (height !== undefined) model.height = height;
      }
      V.appendVariables([model]);
      V.updateList();
      try {
        Entry.playground.reloadPlayground();
      } catch (e) {}
      const v = findVariable(model.id, isList ? 'list' : 'variable');
      if (!v) fail(`${isList ? '리스트' : '변수'} "${name}"를 만들지 못했습니다.`);
      // Entry silently renames a new variable ("각" -> "각1") when ANY object already uses the name.
      // Same-named locals of different objects are valid, and the same-scope case was handled above, so restore it.
      if (v.name_ !== model.name) {
        v.name_ = model.name;
        V.updateList();
      }
      if (v.updateView) v.updateView();
      const res = { name: model.name, id: model.id, kind: model.variableType, scope: objectId ? 'local' : 'global' };
      if (isRealTime) { res.realTime = !!(v && v.isRealTime_); res.note = RT_NOTE; }
      return res;
    }
    const v = findVariable(name, isList ? 'list' : 'variable', objectId ? M.findObject(objectId) : null);
    if (!v || (objectId && v.object_ !== objectId)) fail(`${isList ? '리스트' : '변수'} "${name}"가 ${objectId ? `"${M.findObject(objectId).name}"에 ` : ''}없습니다.`);
    if (action === 'set') {
      if (value !== undefined && !isList) {
        if (v.isRealTime_) v.value_ = value; // offline: setValue goes to the (absent) server, so set the stored initial value directly
        else v.setValue(value);
      }
      if (items !== undefined && isList) {
        v.array_ = items.map((d) => ({ data: d }));
        v.updateView && v.updateView();
      }
      if (visible !== undefined) v.setVisible(!!visible);
      if (x !== undefined) v.setX(Number(x));
      if (y !== undefined) v.setY(-Number(y)); // y-down in Entry; tool takes stage coords (up = +)
      if (isList && width !== undefined) v.setWidth(Number(width));
      if (isList && height !== undefined) v.setHeight(Number(height));
      v.updateView && v.updateView();
      Entry.requestUpdate = true;
      Entry.stage.update();
      return { name: v.name_, id: v.id_, x: v.getX(), y: -v.getY(), value: isList ? (v.array_ || []).map((d) => d.data) : v.getValue(), visible: v.isVisible() };
    }
    if (action === 'rename') {
      if (isList) V.changeListName(v, String(newName));
      else V.changeVariableName(v, String(newName));
      return { name: v.name_ };
    }
    if (action === 'delete') {
      if (isList) V.removeList(v);
      else V.removeVariable(v);
      return { deleted: name };
    }
    fail('알 수 없는 action: ' + action);
  };

  // ---------------------------------------------------------------- block reference
  const CATEGORY_KO = { start: '시작', flow: '흐름', moving: '움직임', looks: '생김새', brush: '붓', text: '글상자', sound: '소리', judgement: '판단', calc: '계산', variable: '자료', func: '함수', analysis: '데이터분석', ai_utilize: '인공지능', expansion: '확장', arduino: '하드웨어' };
  M.blockSpec = function (type, detail) {
    const b = Entry.block[type];
    if (!b) return null;
    const sp = b.params || [];
    const defP = (b.def && b.def.params) || [];
    const keyMap = b.paramsKeyMap || {};
    const rev = {};
    Object.keys(keyMap).forEach((k) => (rev[keyMap[k]] = k));
    const args = [];
    sp.forEach((p, i) => {
      if (NO_INPUT.has(p.type)) return;
      const a = { key: rev[i] || 'P' + i, kind: p.type };
      if (p.type === 'Block') {
        a.accept = p.accept;
        const d = defP[i];
        if (d && d.type) a.default = LITERAL_TYPES.has(d.type) ? d.params && d.params[0] : d.type === 'True' || d.type === 'False' ? d.type === 'True' : { block: d.type, params: d.params && d.params.filter((x) => x !== null && typeof x !== 'object') };
      } else if (p.type === 'Dropdown' || p.type === 'Keyboard') {
        if (p.type === 'Keyboard') a.options = 'key name: a-z, 0-9, space, enter, left, right, up, down, shift, ctrl, alt, esc, tab (or key code)';
        else a.options = (p.options || []).map((o) => (Array.isArray(o) ? (o[0] === o[1] ? String(o[1]) : `${o[1]}=${o[0]}`) : o)).slice(0, detail ? 200 : 40);
        a.default = defP[i] !== undefined && defP[i] !== null ? defP[i] : p.value;
      } else if (p.type === 'DropdownDynamic') {
        a.menu = typeof p.menuName === 'string' ? p.menuName : 'dynamic';
        a.note = 'use the name (변수/리스트/신호/오브젝트/모양/소리/장면 이름) – resolved to id automatically';
        a.default = defP[i];
      } else if (p.type === 'Color') {
        a.note = 'hex color like #ff0000';
        a.default = defP[i];
      } else {
        a.default = defP[i];
      }
      args.push(a);
    });
    let tmpl = (Lang.template && Lang.template[type]) || b.template || '';
    // replace %n by arg keys (skip indicators)
    let k = 0;
    const idxToArg = {};
    sp.forEach((p, i) => {
      if (!NO_INPUT.has(p.type)) idxToArg[i + 1] = args[k++].key;
    });
    tmpl = String(tmpl).replace(/%(\d+)/g, (m, d) => (idxToArg[d] ? `[${idxToArg[d]}]` : ''));
    const py = b.syntax && b.syntax.py;
    let pySyntax;
    if (py && py.length) {
      pySyntax = py.map((s) => (typeof s === 'string' ? s : s.syntax)).filter(Boolean).slice(0, detail ? 10 : 2);
    }
    const out = { type, category: EntryStatic.getCategoryByBlock ? EntryStatic.getCategoryByBlock(type) || b.category : b.category, text: tmpl.replace(/\s+/g, ' ').trim(), shape: b.skeleton, args };
    const ns = (b.statements || []).length;
    if (ns) out.statements = ns;
    if (pySyntax && pySyntax.length && pySyntax[0] !== '') out.python = pySyntax;
    return out;
  };

  M.blockReference = function ({ query, category, types, includeHidden, detail, limit }) {
    const cats = EntryStatic.getAllBlocks();
    if (types && types.length) return { blocks: types.map((t) => M.blockSpec(t, true) || { type: t, error: '없는 블록' }) };
    if (!query && !category) {
      return {
        categories: cats
          .filter((c) => c.category !== 'arduino')
          .map((c) => ({ category: c.category, name: CATEGORY_KO[c.category] || c.category, count: c.blocks.filter((t) => Entry.block[t] && !/AddButton|Button$/.test(t)).length })),
        hint: 'category 또는 query로 검색하세요. 하드웨어/확장 블록은 category="arduino"/"expansion"/"ai_utilize".',
      };
    }
    let pool;
    if (category) {
      const c = cats.find((c) => c.category === category || CATEGORY_KO[c.category] === category);
      if (!c) fail('없는 카테고리: ' + category + ' (가능: ' + cats.map((c) => c.category).join(', ') + ')');
      pool = c.blocks;
    } else {
      pool = includeHidden ? Object.keys(Entry.block) : cats.filter((c) => c.category !== 'arduino').flatMap((c) => c.blocks);
    }
    pool = pool.filter((t) => Entry.block[t] && !/AddButton|Button$/.test(t));
    if (query) {
      const q = String(query).toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      pool = pool.filter((t) => {
        const b = Entry.block[t];
        const text = (t + ' ' + ((Lang.template && Lang.template[t]) || b.template || '') + ' ' + JSON.stringify((b.syntax && b.syntax.py) || '')).toLowerCase();
        return words.every((w) => text.includes(w));
      });
    }
    const total = pool.length;
    const lim = limit || 60;
    return { total, shown: Math.min(total, lim), blocks: pool.slice(0, lim).map((t) => M.blockSpec(t, detail)) };
  };

  // ---------------------------------------------------------------- test runs: mute, frame step, fps
  // Test runs are muted with SoundJS's master mute (Entry's volume blocks change the volume, not the mute,
  // and Entry's own stop resets the volume but never the mute). Stopping, by the AI or by the user,
  // gives the sound back, so a later run the user starts is never silent.
  M.testMute = function (on) {
    const S = window.createjs && createjs.Sound;
    if (!S || !S.setMute || !S.getMute) return false;
    if (!Entry.__mcpMuteHook && Entry.addEventListener) {
      Entry.__mcpMuteHook = true;
      Entry.addEventListener('stop', () => {
        if (!Entry.__mcpMuted) return;
        Entry.__mcpMuted = false;
        try {
          createjs.Sound.setMute(false);
        } catch (e) {}
      });
    }
    if (on) {
      if (!S.getMute()) {
        S.setMute(true);
        Entry.__mcpMuted = true;
      }
    } else if (Entry.__mcpMuted) {
      S.setMute(false);
      Entry.__mcpMuted = false;
    }
    return !!Entry.__mcpMuted;
  };
  M.isTestMuted = () => !!Entry.__mcpMuted;

  // Advance the running project by n frames by hand (pauses it first). Works while the window is hidden
  // or minimized, when the browser slows or stops the engine's timer. 3 frames at a time with a short
  // rest in between, so a heavy project does not freeze the page.
  // a pause that background tabs do not throttle (setTimeout there waits a second or more)
  const yieldTask = () =>
    new Promise((r) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => r();
      ch.port2.postMessage(0);
    });
  M.stepFrames = async function (n) {
    n = Math.max(1, Math.min(600, Math.floor(Number(n) || 1)));
    if (Entry.engine.isState('stop')) fail('실행 중이 아닙니다. entry_run(start)로 실행한 뒤 step 하세요.');
    if (Entry.engine.isState('run')) Entry.engine.togglePause();
    await yieldTask();
    const t0 = performance.now();
    // "wait N seconds" blocks use real timers that stand still while paused: move them on one frame per step
    // (waits started during the steps get paused first, like the engine does for the ones it already had)
    const frameMs = 1000 / (Entry.FPS || 60);
    const held = new Set(Entry.timerInstances || []);
    const tickWaits = () => {
      (Entry.timerInstances || []).slice().forEach((t) => {
        if (!t.cb) return;
        if (!held.has(t)) {
          held.add(t);
          t.pause();
        }
        t.ms -= frameMs;
        if (t.ms <= 0) t.callback();
      });
    };
    for (let i = 0; i < n; i++) {
      try {
        tickWaits();
      } catch (e) {}
      Entry.container.mapObjectOnScene(Entry.engine.computeFunction);
      try {
        if (typeof Entry.engine._processEngineTimeouts === 'function') Entry.engine._processEngineTimeouts();
      } catch (e) {}
      if (i % 3 === 2 && i < n - 1) await yieldTask();
    }
    Entry.requestUpdate = true;
    try {
      Entry.stage.update();
    } catch (e) {}
    return { stepped: n, ms: Math.round(performance.now() - t0), engine: Entry.engine.state };
  };
  M.resumeRun = function () {
    if (Entry.engine.isState('pause')) Entry.engine.togglePause();
    return Entry.engine.state;
  };

  // engine updates per second while running (Entry aims at 60): counts its per-frame timeout pass
  M.measureFps = async function (ms) {
    const e = Entry.engine;
    if (!e.isState('run') || e.isState('pause') || typeof e._processEngineTimeouts !== 'function') return null;
    const own = Object.prototype.hasOwnProperty.call(e, '_processEngineTimeouts');
    const orig = e._processEngineTimeouts;
    let n = 0;
    e._processEngineTimeouts = function () {
      n++;
      return orig.apply(this, arguments);
    };
    const t0 = performance.now();
    try {
      await sleep(ms || 600);
    } finally {
      if (own) e._processEngineTimeouts = orig;
      else delete e._processEngineTimeouts;
    }
    return Math.round((n * 1000) / Math.max(1, performance.now() - t0));
  };

  // ---------------------------------------------------------------- runtime
  // opts.variables / lists / objects: arrays of names to include. When any of them is given, the other
  // sections are left out (only the asked values come back).
  M.runtimeState = function (opts) {
    opts = opts || {};
    const anyFilter = ['variables', 'lists', 'objects'].some((k) => Array.isArray(opts[k]));
    const want = (k) => !anyFilter || Array.isArray(opts[k]);
    const match = (k, key, name) => !Array.isArray(opts[k]) || opts[k].some((n) => String(n) === key || String(n) === name);
    const st = {
      engine: Entry.engine.state,
      scene: Entry.scene.selectedScene && Entry.scene.selectedScene.name,
      timer: Entry.engine.projectTimer ? Entry.engine.projectTimer.getValue && Entry.engine.projectTimer.getValue() : undefined,
    };
    // token saving: numbers are shown to 4 decimals; with no filter while running, only values changed since
    // the run started are listed (the rest are counted in `unchanged`), lists are cut to 30 items
    const r4 = (n) => {
      if (typeof n === 'number') return Number.isInteger(n) ? n : Math.round(n * 1e4) / 1e4;
      // Entry keeps computed values as strings ("0.864197523"): shorten long decimals, keep the string type
      if (typeof n === 'string' && /^-?\d+\.\d{5,}$/.test(n)) return String(Math.round(Number(n) * 1e4) / 1e4);
      return n;
    };
    const snap = !anyFilter && Entry.engine.state !== 'stop' ? M._runSnap : null;
    let unchanged = 0;
    if (want('variables')) {
      st.variables = {};
      vc().variables_.forEach((v) => {
        if (!anyFilter && v.name_ === WM.varName) return;
        const key = v.object_ ? `${(M.findObject(v.object_, { optional: true }) || {}).name}.${v.name_}` : v.name_;
        if (!match('variables', key, v.name_)) return;
        const cur = v.getValue();
        if (snap && Object.prototype.hasOwnProperty.call(snap.vars, v.id_) && String(cur) === String(snap.vars[v.id_])) return void unchanged++;
        st.variables[key] = r4(cur);
      });
    }
    if (want('lists')) {
      st.lists = {};
      vc().lists_.forEach((v) => {
        const key = v.object_ ? `${(M.findObject(v.object_, { optional: true }) || {}).name}.${v.name_}` : v.name_;
        if (!match('lists', key, v.name_)) return;
        const all = (v.array_ || []).map((d) => d.data);
        if (snap && Object.prototype.hasOwnProperty.call(snap.lists, v.id_) && JSON.stringify(all) === JSON.stringify(snap.lists[v.id_])) return void unchanged++;
        const cap = Array.isArray(opts.lists) ? 1000 : 30;
        st.lists[key] = all.slice(0, cap).map(r4);
        if (all.length > cap) st.lists[key].push(`…(+${all.length - cap}개, 전체는 entry_runtime_state lists=['${key}'])`);
      });
    }
    if (unchanged) st.unchanged = `${unchanged}개 변수/리스트는 실행 시작 때와 값이 같아 생략(필요하면 entry_runtime_state에 이름을 지정)`;
    if (want('objects')) st.objects = [];
    if (anyFilter) {
      const asked = [].concat(opts.variables || [], opts.lists || []).map(String);
      const found = new Set([].concat(Object.keys(st.variables || {}), Object.keys(st.lists || {})).flatMap((k) => [k, k.split('.').pop()]));
      const missing = asked.filter((n) => !found.has(n));
      if (missing.length) st.notFound = missing;
    }
    (want('objects') ? Entry.container.getCurrentObjects() : []).forEach((o) => {
      if (!match('objects', o.name, o.name)) return;
      const e = o.entity;
      const clones = o.clonedEntities ? o.clonedEntities.length : 0;
      const r = { name: o.name, x: round(e.getX()), y: round(e.getY()), size: round(e.getSize()), direction: round(e.getDirection()), rotation: round(e.getRotation()), visible: e.getVisible(), clones };
      if (o.objectType === 'textBox') r.text = e.getText();
      else r.picture = (o.pictures.find((p) => p.id === (e.picture && e.picture.id)) || {}).name;
      try {
        if (e.dialog && e.dialog.message_) r.saying = String(e.dialog.message_);
      } catch (err) {}
      st.objects.push(r);
    });
    try {
      const ans = Entry.container.inputValue;
      if (ans && ans.getValue) st.answer = ans.getValue();
      st.waitingForAnswer = !!(Entry.stage.inputField && Entry.stage.inputField._isHidden === false);
    } catch (e) {}
    return st;
  };

  // ---------------------------------------------------------------- watch (sample values over time)
  // Replaces hand-written eval_js polling loops: samples object props / variables / list lengths every interval
  // and returns a short summary per item (numbers: first/last/min/max/biggest jump; others: values seen + order).
  const WATCH_PROPS = {
    x: (o) => o.entity.getX(),
    y: (o) => o.entity.getY(),
    size: (o) => o.entity.getSize(),
    direction: (o) => o.entity.getDirection(),
    rotation: (o) => o.entity.getRotation(),
    visible: (o) => o.entity.getVisible(),
    picture: (o) => (o.entity.picture && o.entity.picture.name) || null,
    text: (o) => (o.objectType === 'textBox' ? o.entity.getText() : null),
    saying: (o) => (o.entity.dialog && o.entity.dialog.message_ ? String(o.entity.dialog.message_) : ''),
    clones: (o) => (o.clonedEntities ? o.clonedEntities.length : 0),
  };
  M.watch = async function (opts) {
    opts = opts || {};
    const clamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : d));
    const dur = clamp(opts.duration_ms, 100, 30000, 2000);
    const iv = clamp(opts.interval_ms, 16, 1000, 50);
    const props = Array.isArray(opts.props) && opts.props.length ? opts.props : ['x', 'y', 'picture', 'visible'];
    const badProp = props.filter((p) => !WATCH_PROPS[p]);
    if (badProp.length) fail(`모르는 속성: ${badProp.join(', ')} (가능: ${Object.keys(WATCH_PROPS).join(', ')})`);
    const findData = (list, n, kind) => {
      const v = list.find((x) => dataLabel(x) === n) || list.find((x) => x.name_ === n);
      if (!v) fail(`${kind} "${n}"가 없습니다.`);
      return v;
    };
    const getters = [];
    (opts.objects || []).forEach((n) => {
      const o = M.findObject(n);
      props.forEach((p) => getters.push([`${o.name}.${p}`, () => WATCH_PROPS[p](o)]));
    });
    (opts.variables || []).forEach((n) => {
      const v = findData(vc().variables_, n, '변수');
      getters.push([dataLabel(v), () => v.getValue()]);
    });
    (opts.lists || []).forEach((n) => {
      const l = findData(vc().lists_, n, '리스트');
      getters.push([dataLabel(l) + '.length', () => (l.array_ || []).length]);
    });
    if (!getters.length) fail('objects, variables, lists 중 하나 이상을 주세요.');
    if (opts.start) await M.run({ scene: opts.scene });
    const isNum = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
    const tr = getters.map(() => ({ n: 0, num: true, changes: 0, min: Infinity, max: -Infinity, step: 0, counts: new Map(), seq: [] }));
    const t0 = performance.now();
    let samples = 0;
    let err = null;
    for (;;) {
      const t = Math.round(performance.now() - t0);
      getters.forEach(([, g], i) => {
        let v;
        try {
          v = g();
        } catch (e) {
          v = 'ERR:' + e.message;
        }
        const s = tr[i];
        if (s.n === 0) s.first = v;
        else if (String(v) !== String(s.last)) {
          s.changes++;
          if (isNum(v) && isNum(s.last)) s.step = Math.max(s.step, Math.abs(Number(v) - Number(s.last)));
        }
        if (s.n === 0 || String(v) !== String(s.last)) {
          if (s.seq.length < 20) s.seq.push(`${typeof v === 'number' ? Math.round(v * 100) / 100 : v}@${t}`);
        }
        if (isNum(v)) {
          s.min = Math.min(s.min, Number(v));
          s.max = Math.max(s.max, Number(v));
        } else s.num = false;
        const k = String(v);
        if (s.counts.has(k) || s.counts.size < 30) s.counts.set(k, (s.counts.get(k) || 0) + 1);
        s.last = v;
        s.n++;
      });
      samples++;
      if (performance.now() - t0 >= dur) break;
      if (opts.until_stop !== false && Entry.engine.state === 'stop' && samples > 1) {
        err = '실행이 멈춰서 일찍 끝냄';
        break;
      }
      await sleep(iv);
    }
    const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
    const out = {};
    getters.forEach(([key], i) => {
      const s = tr[i];
      if (s.num && typeof s.first !== 'boolean') {
        const o = { first: r2(Number(s.first)), last: r2(Number(s.last)), min: r2(s.min), max: r2(s.max), changes: s.changes };
        if (s.changes) o.maxStep = r2(s.step);
        if (s.changes && s.changes < 20) o.timeline = s.seq;
        out[key] = s.changes ? o : { value: r2(Number(s.first)), changes: 0 };
      } else {
        out[key] = s.changes ? { first: s.first, last: s.last, changes: s.changes, seen: Object.fromEntries(s.counts), timeline: s.seq } : { value: s.first, changes: 0 };
      }
    });
    const res = { samples, ms: Math.round(performance.now() - t0), engine: Entry.engine.state, watch: out };
    if (err) res.note = err;
    return res;
  };

  // Entry runs from the scene selected in the editor. Start from the first scene unless told otherwise
  // (scene: name / index, or 'current'), and remember the values so a stop can put them back.
  M.run = async function (opts) {
    opts = opts || {};
    if (Entry.engine.state === 'run') return { engine: 'run', note: 'already running' };
    if (Entry.engine.state === 'stopping') await M.ensureStopped();
    if (Entry.engine.state === 'stop') {
      if (opts.scene !== 'current') {
        const sc = opts.scene !== undefined && opts.scene !== null && opts.scene !== '' ? M.findScene(opts.scene) : scenes()[0];
        if (sc && Entry.scene.selectedScene !== sc) {
          Entry.scene.selectScene(sc);
          await sleep(150);
        }
      }
      if (!M._base) M._base = valueSnapshot();
      M._runSnap = valueSnapshot();
    }
    M.installHooks().runStart = Date.now();
    Entry.engine.toggleRun();
    await sleep(100);
    return { engine: Entry.engine.state, scene: Entry.scene.selectedScene && Entry.scene.selectedScene.name };
  };
  M.stop = async function () {
    M._lastRestored = null;
    await M.ensureStopped();
    const res = { engine: Entry.engine.state };
    if (M._lastRestored && M._lastRestored.length) res.restoredValues = M._lastRestored;
    return res;
  };
  // called whenever a stop finished: Entry restores values itself at the end of stopping; make sure it did
  M.afterStop = function () {
    if (!M._runSnap) return;
    const left = diffValues(M._runSnap);
    if (left.length) {
      applyValues(M._runSnap, left);
      M._lastRestored = left.map((d) => d.name);
    }
    M._runSnap = null;
  };

  // ---------------------------------------------------------------- test helpers: hooks, waits, events
  // Hooks stay installed across bridge re-injects, so their data lives on window.
  const hooks = () => (window.__entryMcpHooks = window.__entryMcpHooks || { sounds: [], probe: null, step: 0, runStart: 0 });
  M.installHooks = function () {
    const H = hooks();
    try {
      const S = window.createjs && createjs.Sound;
      if (S && !S.play.__mcp) {
        const play = S.play;
        const hooked = function (src) {
          const inst = play.apply(this, arguments);
          try {
            const L = window.__entryMcpHooks.sounds;
            L.push({ t: Date.now(), id: typeof src === 'string' ? src : String((src && src.src) || src), state: inst && inst.playState });
            if (L.length > 500) L.splice(0, L.length - 500);
          } catch (e) {}
          return inst;
        };
        hooked.__mcp = true;
        S.play = hooked;
      }
      // "stop all sounds" (block, scene change, stop button) and "stop this object's / other objects' sounds"
      const U = Entry.Utils;
      if (U && typeof U.forceStopSounds === 'function' && !U.forceStopSounds.__mcp) {
        const stopAll = U.forceStopSounds;
        const st = function () {
          try {
            window.__entryMcpHooks.sounds.push({ t: Date.now(), id: null, state: 'stopAll' });
          } catch (e) {}
          return stopAll.apply(this, arguments);
        };
        st.__mcp = true;
        U.forceStopSounds = st;
      }
      const B = Entry.block && Entry.block.sound_silent_all;
      if (B && typeof B.func === 'function' && !B.func.__mcp) {
        const f = B.func;
        const g = function (sprite, script) {
          try {
            const target = script.getField('TARGET', script);
            if (target !== 'all') window.__entryMcpHooks.sounds.push({ t: Date.now(), id: null, state: 'stop:' + target, object: sprite && sprite.parent && sprite.parent.name });
          } catch (e) {}
          return f.apply(this, arguments);
        };
        g.__mcp = true;
        B.func = g;
      }
    } catch (e) {}
    try {
      const P = Entry.Code && Entry.Code.prototype;
      if (P && P.raiseEvent && !P.raiseEvent.__mcp) {
        const raise = P.raiseEvent;
        const hooked = function (eventType, entity, value) {
          const r = raise.apply(this, arguments);
          try {
            const h = window.__entryMcpHooks;
            if (h.probe && r && r.length) h.probe.push({ step: h.step, event: eventType, value, object: entity && entity.parent && entity.parent.name, clone: !!(entity && entity.isClone), n: r.length });
          } catch (e) {}
          return r;
        };
        hooked.__mcp = true;
        P.raiseEvent = hooked;
      }
    } catch (e) {}
    return H;
  };
  M.installHooks();

  const soundIndex = () => {
    const idx = new Map();
    allObjects().forEach((o) => (o.sounds || []).forEach((s) => idx.set(s.id, { name: s.name, object: o.name })));
    return idx;
  };
  // sounds played since the run started (or the last `since`), and whether each sound is loaded
  M.soundState = function (opts) {
    opts = opts || {};
    const H = hooks();
    const idx = soundIndex();
    const since = opts.all ? 0 : H.runStart || 0;
    const t0 = H.runStart || since;
    const log = H.sounds
      .filter((e) => e.t >= since)
      .map((e) => {
        if (e.state === 'stopAll') return { ms: e.t - t0, stopAll: true };
        if (/^stop:/.test(e.state)) return { ms: e.t - t0, stop: e.state.slice(5), object: e.object };
        const s = idx.get(e.id) || {};
        const r = { ms: e.t - t0, sound: s.name || e.id, object: s.object, ok: e.state !== 'playFailed' };
        if (e.state && e.state !== 'playSucceeded' && e.state !== 'playFailed') r.state = e.state;
        return r;
      });
    const res = { since: since ? 'run start' : 'all', played: log.slice(-(opts.limit || 100)) };
    if (log.length > res.played.length) res.olderOmitted = log.length - res.played.length;
    const failed = log.filter((e) => e.ok === false).length;
    if (failed) res.failed = failed;
    if (opts.loaded !== false) {
      const notLoaded = [];
      idx.forEach((s, id) => {
        let ok = false;
        try {
          ok = !!(Entry.soundQueue && Entry.soundQueue.getResult && Entry.soundQueue.getResult(id));
        } catch (e) {}
        try {
          ok = ok || (!!createjs.Sound._idHash[id] && createjs.Sound.loadComplete(id) === true);
        } catch (e) {}
        if (!ok) notLoaded.push(`${s.object}/${s.name}`);
      });
      res.sounds = idx.size;
      if (notLoaded.length) res.notLoaded = notLoaded.slice(0, 50);
    }
    return res;
  };

  // conditions for waits: {variable, object?, op?, value} | {list, op?, value} (length, or op:'contains')
  // | {object, prop, op?, value} | {engine} | {scene} | {answer_waiting} | {sound_played}
  const OPS = ['==', '!=', '>', '>=', '<', '<=', 'contains'];
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : null);
  function compare(a, op, b) {
    const na = num(a);
    const nb = num(b);
    const both = na !== null && nb !== null;
    switch (op) {
      case '==':
        return both ? na === nb : String(a) === String(b);
      case '!=':
        return both ? na !== nb : String(a) !== String(b);
      case '>':
        return both ? na > nb : String(a) > String(b);
      case '>=':
        return both ? na >= nb : String(a) >= String(b);
      case '<':
        return both ? na < nb : String(a) < String(b);
      case '<=':
        return both ? na <= nb : String(a) <= String(b);
      case 'contains':
        return Array.isArray(a) ? a.some((x) => compare(x, '==', b)) : String(a).includes(String(b));
    }
    return false;
  }
  const findData = (kind, name, objectRef) => {
    const arr = kind === 'list' ? vc().lists_ : vc().variables_;
    const o = objectRef ? M.findObject(objectRef) : null;
    const cands = arr.filter((v) => v.name_ === name || v.id_ === name);
    const d = o ? cands.find((v) => v.object_ === o.id) : cands.find((v) => !v.object_) || cands[0];
    if (!d) fail(`${kind === 'list' ? '리스트' : '변수'} "${name}"${o ? `(오브젝트 "${o.name}")` : ''}가 없습니다.`);
    return d;
  };
  const OBJ_PROPS = ['x', 'y', 'size', 'direction', 'rotation', 'visible', 'picture', 'text', 'saying', 'clones'];
  function condReader(c) {
    if (!c || typeof c !== 'object') fail('조건은 {variable:"이름", op:"==", value:3} 같은 객체여야 합니다.');
    const op = c.op || (c.list !== undefined && c.value !== undefined && typeof c.value !== 'number' ? 'contains' : '==');
    if (!OPS.includes(op)) fail(`op는 ${OPS.join(' ')} 중 하나입니다: ${op}`);
    if (c.variable !== undefined) {
      const d = findData('variable', String(c.variable), c.object);
      return { label: `${c.object ? c.object + '.' : ''}${c.variable}`, op, want: c.value, read: () => d.getValue() };
    }
    if (c.list !== undefined) {
      const d = findData('list', String(c.list), c.object);
      const items = () => (d.array_ || []).map((x) => x.data);
      return op === 'contains' ? { label: `${c.list} 항목`, op, want: c.value, read: items, show: () => items().length + '개' } : { label: `${c.list} 길이`, op, want: c.value, read: () => items().length };
    }
    if (c.object !== undefined) {
      const o = M.findObject(c.object);
      const prop = c.prop || 'visible';
      if (!OBJ_PROPS.includes(prop)) fail(`prop은 ${OBJ_PROPS.join(', ')} 중 하나입니다: ${prop}`);
      const read = () => {
        const e = o.entity;
        switch (prop) {
          case 'x':
            return round(e.getX());
          case 'y':
            return round(e.getY());
          case 'size':
            return round(e.getSize());
          case 'direction':
            return round(e.getDirection());
          case 'rotation':
            return round(e.getRotation());
          case 'visible':
            return !!e.getVisible();
          case 'picture':
            return (o.pictures.find((p) => p.id === (e.picture && e.picture.id)) || {}).name;
          case 'text':
            return e.getText ? e.getText() : '';
          case 'saying':
            return e.dialog && e.dialog.message_ ? String(e.dialog.message_) : '';
          case 'clones':
            return o.clonedEntities ? o.clonedEntities.length : 0;
        }
      };
      return { label: `${o.name}.${prop}`, op, want: c.value === undefined && prop === 'visible' ? true : c.value, read };
    }
    if (c.engine !== undefined) return { label: '엔진', op: '==', want: String(c.engine), read: () => Entry.engine.state, isEngine: true };
    if (c.scene !== undefined) return { label: '장면', op: '==', want: String(c.scene), read: () => Entry.scene.selectedScene && Entry.scene.selectedScene.name };
    if (c.answer_waiting !== undefined)
      return {
        label: '대답 기다림',
        op: '==',
        want: !!c.answer_waiting,
        read: () => {
          try {
            return !!(Entry.stage.inputField && Entry.stage.inputField._isHidden === false);
          } catch (e) {
            return false;
          }
        },
      };
    if (c.sound_played !== undefined) {
      const name = String(c.sound_played);
      const ids = [];
      soundIndex().forEach((s, id) => {
        if (s.name === name) ids.push(id);
      });
      if (!ids.length) fail(`소리 "${name}"가 작품에 없습니다.`);
      return { label: `소리 ${name} 재생`, op: '==', want: true, read: () => hooks().sounds.some((e) => e.t >= (hooks().runStart || 0) && ids.includes(e.id) && e.state !== 'playFailed') };
    }
    fail('조건에는 variable / list / object(+prop) / engine / scene / answer_waiting / sound_played 중 하나가 필요합니다.');
  }
  const asList = (u) => (Array.isArray(u) ? u : u ? [u] : []);
  M.checkUntil = function (until, any) {
    const rs = asList(until).map(condReader);
    if (!rs.length) fail('until 조건이 비어 있습니다.');
    const met = rs.map((r) => {
      try {
        return compare(r.read(), r.op, r.want);
      } catch (e) {
        return false;
      }
    });
    const values = {};
    rs.forEach((r) => {
      try {
        values[r.label] = r.show ? r.show() : r.read();
      } catch (e) {
        values[r.label] = '(읽기 실패)';
      }
    });
    return { met: any ? met.some(Boolean) : met.every(Boolean), each: met, values, readers: rs };
  };
  // Poll every ~10 ms inside the renderer (no CDP round trips) for up to maxMs.
  M.waitUntil = async function (until, opts) {
    opts = opts || {};
    const maxMs = Math.max(0, Math.min(Number(opts.maxMs) || 10000, 55000));
    const t0 = Date.now();
    let r = M.checkUntil(until, opts.any);
    const watchesEngine = r.readers.some((x) => x.isEngine);
    while (!r.met && Date.now() - t0 < maxMs) {
      if (!watchesEngine && Entry.engine.state === 'stop') return { met: false, ms: Date.now() - t0, values: r.values, stopped: true };
      await sleep(10);
      r = M.checkUntil(until, opts.any);
    }
    return { met: r.met, ms: Date.now() - t0, values: r.values };
  };

  // record which objects' scripts each input / event started
  M.probeStart = function () {
    const H = M.installHooks();
    H.probe = [];
    H.step = 0;
    return true;
  };
  M.probeStep = function (i) {
    hooks().step = i;
    return true;
  };
  M.probeStop = function () {
    const H = hooks();
    const rec = H.probe || [];
    H.probe = null;
    const bySteps = {};
    rec.forEach((r) => {
      const s = (bySteps[r.step] = bySteps[r.step] || {});
      let v = r.value;
      if (r.event === 'when_message_cast') v = (vc().messages_.find((m) => m.id === v) || {}).name || v;
      const key = r.event + (v !== undefined && r.event !== 'keyPress' ? ':' + v : '');
      const e = (s[key] = s[key] || {});
      const who = r.object + (r.clone ? '(복제본)' : '');
      e[who] = (e[who] || 0) + r.n;
    });
    return bySteps;
  };
  // let key events reach Entry: it ignores keys while a text box / editor has the focus
  M.releaseFocus = function () {
    const a = document.activeElement;
    if (!a || a === document.body) return null;
    const t = String(a.type || '').toLowerCase();
    const isText = a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && ['text', 'number', 'search', 'textarea', ''].includes(t)) || a.isContentEditable;
    if (!isText) return null;
    try {
      if (Entry.stage.inputField && Entry.stage.inputField._isHidden === false) return null; // answering an ask block
    } catch (e) {}
    a.blur();
    return a.tagName.toLowerCase() + (a.className && typeof a.className === 'string' ? '.' + a.className.split(' ')[0] : '');
  };
  M.fireSignal = function (name) {
    if (Entry.engine.state !== 'run') fail('실행 중이 아닙니다. entry_run start 뒤에 보내세요.');
    const m = vc().messages_.find((x) => x.name === name || x.id === name);
    if (!m) fail(`신호 "${name}"가 없습니다. 있는 신호: ${vc().messages_.map((x) => x.name).join(', ')}`);
    Entry.engine.raiseMessage(m.id);
    return { signal: m.name };
  };
  M.fireObjectClick = async function (ref, holdMs) {
    if (Entry.engine.state !== 'run') fail('실행 중이 아닙니다. entry_run start 뒤에 보내세요.');
    const o = M.findObject(ref);
    if (Entry.scene.selectedScene !== o.scene) fail(`"${o.name}"는 지금 장면(${Entry.scene.selectedScene.name})에 없습니다.`);
    Entry.engine.fireEventOnEntity('when_object_click', o.entity);
    await sleep(Math.max(16, Math.min(Number(holdMs) || 60, 5000)));
    Entry.engine.fireEventOnEntity('when_object_click_canceled', o.entity);
    return { object: o.name };
  };

  // N stage frames at a fixed interval drawn into one sheet (motion, flicker and transitions in one image)
  M.captureFrames = async function (opts) {
    opts = opts || {};
    const c = document.getElementById('entryCanvas') || document.querySelector('canvas#entryCanvas, .entryCanvasWorkspace canvas');
    if (!c) fail('무대 캔버스를 찾지 못했습니다.');
    const n = Math.max(2, Math.min(Number(opts.frames) || 8, 60));
    const interval = Math.max(16, Number(opts.intervalMs) || 100);
    // columns: the fewest empty cells among sqrt(n)..sqrt(n)+2 (at most 8 wide)
    let cols = Number(opts.columns);
    if (!cols) {
      const c0 = Math.ceil(Math.sqrt(n));
      cols = c0;
      for (let c = c0; c <= Math.min(c0 + 2, 8, n); c++) if (c * Math.ceil(n / c) - n < cols * Math.ceil(n / cols) - n) cols = c;
    }
    cols = Math.max(1, Math.min(cols, n));
    const cw = Math.max(80, Math.min(Number(opts.cellWidth) || (n > 16 ? 160 : 240), 480));
    const ch = Math.round((cw * c.height) / c.width);
    const rows = Math.ceil(n / cols);
    const sheet = document.createElement('canvas');
    sheet.width = cols * cw;
    sheet.height = rows * ch;
    const g = sheet.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, sheet.width, sheet.height);
    const times = [];
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      if (i) {
        const wait = t0 + i * interval - performance.now();
        if (wait > 0) await sleep(wait);
      }
      M.forceRender();
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * ch;
      g.drawImage(c, x, y, cw, ch);
      const ms = Math.round(performance.now() - t0);
      times.push(ms);
      const label = `${i + 1}  ${ms}ms`;
      g.font = '11px sans-serif';
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(x, y, g.measureText(label).width + 8, 15);
      g.fillStyle = '#ffffff';
      g.fillText(label, x + 4, y + 11);
      g.strokeStyle = '#999999';
      g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
    }
    return { png: sheet.toDataURL('image/png').split(',')[1], frames: n, intervalMs: interval, times, columns: cols, rows, cell: [cw, ch], engine: Entry.engine.state };
  };

  // Force-render the stage and read the canvas pixels directly.
  // Entry only redraws on requestAnimationFrame, which pauses while the window is hidden/occluded,
  // so a compositor screenshot can show an old frame even though the program keeps running.
  M.forceRender = function () {
    try {
      if (Entry.stage && Entry.stage.updateForce) Entry.stage.updateForce();
      else if (Entry.stage && Entry.stage.update) {
        Entry.requestUpdate = true;
        Entry.stage.update();
      }
      return true;
    } catch (e) {
      return false;
    }
  };
  M.captureStage = function () {
    const c = document.getElementById('entryCanvas') || document.querySelector('canvas#entryCanvas, .entryCanvasWorkspace canvas');
    if (!c) return null;
    M.forceRender();
    try {
      return c.toDataURL('image/png').split(',')[1];
    } catch (e) {
      return null; // e.g. tainted canvas → caller falls back to a compositor screenshot
    }
  };

  M.stageRect = function () {
    const c = document.getElementById('entryCanvas') || document.querySelector('canvas#entryCanvas, .entryCanvasWorkspace canvas');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height, dpr: window.devicePixelRatio || 1 };
  };

  // ---------------------------------------------------------------- project level
  // online: the server opens a fresh https://playentry.org/ws/new tab first (so an already saved online
  // project is never replaced); here only "empty" and the name are applied.
  M.newProject = async function (name, empty) {
    await M.ensureStopped();
    if (!M.isOnline()) {
      const ws = M.ws();
      await ws.loadProject();
      for (let i = 0; i < 50 && !(Entry.container && Entry.container.getAllObjects); i++) await sleep(100);
      await sleep(500);
    } else if (!/^\/ws\/new\/?$/.test(location.pathname)) fail('온라인 새 작품은 새 작품 화면(/ws/new)에서만 만들 수 있습니다.');
    if (empty) {
      allObjects().slice().forEach((o) => Entry.container.removeObject(o, true));
    }
    if (name) M.setProjectName(name);
    M.resetBaseline();
    return M.summary({ brief: true });
  };
  M.setProjectName = function (name) {
    const has = name !== undefined && name !== null && name !== '';
    if (M.isOnline()) {
      const t = onlineTitleInput();
      if (!t) fail('온라인 작품 이름 입력칸을 찾지 못했습니다.');
      if (has) {
        // React keeps the value in its state: set it the way typing does
        const v = String(name).slice(0, t.maxLength > 0 ? t.maxLength : 30);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(t, v);
        t.dispatchEvent(new Event('input', { bubbles: true }));
        t.dispatchEvent(new Event('change', { bubbles: true }));
        t.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
        t.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      }
      return t.value;
    }
    const ws = M.ws();
    if (has) {
      try {
        ws.props.CommonActions.changeProjectName(String(name));
      } catch (e) {}
    }
    return ws._getProjectName();
  };
  M.loadProjectJson = async function (project) {
    await M.ensureStopped();
    if (typeof project === 'string') project = JSON.parse(project);
    if (M.isOnline()) {
      Entry.clearProject();
      Entry.loadProject(project);
    } else {
      const ws = M.ws();
      await ws.loadProject(project);
    }
    await sleep(800);
    M.resetBaseline();
    const res = M.summary({ brief: true });
    if (M.isOnline()) {
      // pictures / sounds saved by the offline app point at files on that computer
      const local = [];
      allObjects().forEach((o) => [...(o.pictures || []), ...(o.sounds || [])].forEach((x) => {
        const u = String(x.fileurl || '');
        if (/^([a-zA-Z]:[\\/]|file:|\/[^/]*temp\/)|[\\/]temp[\\/]/.test(u)) local.push(o.name + '/' + x.name);
      }));
      if (local.length) res.warning = `내 컴퓨터 파일을 가리키는 그림·소리 ${local.length}개(${local.slice(0, 5).join(', ')}${local.length > 5 ? ' …' : ''})는 온라인에서 보이지 않거나 저장되지 않습니다. 라이브러리 그림·소리로 바꾸거나 사용자에게 엔트리 화면에서 직접 올려 달라고 하세요.`;
      if (!/^\/ws\/new\/?$/.test(location.pathname)) res.note = '이 탭의 온라인 작품 내용을 불러온 작품으로 바꿨습니다. 이 상태로 저장하면 이 주소의 온라인 작품을 덮어씁니다.';
    }
    return res;
  };
  M.openEnt = async function (path) {
    M.needOffline('.ent 파일 열기');
    await M.ensureStopped();
    const project = await window.ipcInvoke('loadProject', path);
    project.savedPath = path;
    return M.loadProjectJson(project);
  };
  // Files of Entry's temp folder the open project uses (by file stem), the temp folder itself, and counts
  // to compare with the saved file.
  M.projectFiles = function () {
    let tempRoot = null;
    const keep = new Set();
    const add = (u) => {
      if (typeof u !== 'string' || !u) return;
      const s = u.replace(/\\/g, '/');
      const i = s.lastIndexOf('/temp/');
      if (i >= 0 && !tempRoot && /^([a-zA-Z]:)?\//.test(s)) tempRoot = s.slice(0, i + 5);
      const base = s.split('/').pop().replace(/\.[^.]*$/, '');
      if (base) keep.add(base);
    };
    let pictures = 0;
    let sounds = 0;
    allObjects().forEach((o) => {
      (o.pictures || []).forEach((p) => {
        pictures++;
        add(p.fileurl);
        add(p.thumbUrl);
        if (p.filename) keep.add(String(p.filename).replace(/\.[^.]*$/, ''));
      });
      (o.sounds || []).forEach((s) => {
        sounds++;
        add(s.fileurl);
        add(s.path);
        if (s.filename) keep.add(String(s.filename).replace(/\.[^.]*$/, ''));
      });
    });
    return { tempRoot, keep: [...keep], counts: M.saveCounts(pictures, sounds) };
  };
  M.soundList = function (object) {
    const objs = object ? [M.findObject(object)] : allObjects();
    const sounds = [];
    objs.forEach((o) => (o.sounds || []).forEach((s) => sounds.push({ object: o.id, objectName: o.name, id: s.id, name: s.name, ext: s.ext, fileurl: s.fileurl, path: s.path, filename: s.filename })));
    return { tempRoot: M.projectFiles().tempRoot, sounds };
  };
  M.saveCounts = function (pictures, sounds) {
    const V = vc();
    if (pictures === undefined) {
      pictures = 0;
      sounds = 0;
      allObjects().forEach((o) => {
        pictures += (o.pictures || []).length;
        sounds += (o.sounds || []).length;
      });
    }
    return { scenes: scenes().length, objects: allObjects().length, pictures, sounds, variables: V.variables_.length, lists: V.lists_.map((l) => l.name_), messages: V.messages_.length, functions: Object.keys(V.functions_).length };
  };

  // opts.scene: save with that scene selected; else opts.firstScene (default true): the first scene, so the work opens there.
  // opts.restoreValues: put variables / lists back to their values from open time (+ entry_data edits) first.
  // online: the page's own save (same as Ctrl+S / 저장하기) into the user's account. Reports what the page showed.
  // thumbnailScene: the site always draws the FIRST scene's stage as the thumbnail
  // (selectObjectContainer(scenes_[0]) → capture → selectObjectContainer(selectedScene)); redirect that one call.
  M.onlineSave = async function (name, thumbnailScene) {
    if (!M.isOnline()) fail('온라인 엔트리가 아닙니다.');
    await M.ensureStopped();
    if (name) M.setProjectName(name);
    const thumb = thumbnailScene ? M.findScene(thumbnailScene) : null;
    const stage = Entry.stage;
    const origSelect = stage.selectObjectContainer;
    const ownSelect = Object.prototype.hasOwnProperty.call(stage, 'selectObjectContainer');
    let redirected = false;
    if (thumb && thumb !== scenes()[0]) {
      stage.selectObjectContainer = function (sc) {
        if (!redirected && sc === Entry.scene.scenes_[0]) {
          redirected = true;
          sc = thumb;
        }
        return origSelect.call(this, sc);
      };
    }
    try {
      return await onlineSaveRun(name, thumb, () => redirected);
    } finally {
      if (stage.selectObjectContainer !== origSelect) {
        if (ownSelect) stage.selectObjectContainer = origSelect;
        else delete stage.selectObjectContainer;
      }
      if (redirected) {
        try {
          origSelect.call(stage, Entry.scene.selectedScene);
          Entry.stage.update();
        } catch (e) {}
      }
    }
  };
  const onlineSaveRun = async function (name, thumb, wasRedirected) {
    try {
      Entry.stage.handle && Entry.stage.handle.setVisible(false);
      Entry.stage.update();
    } catch (e) {}
    M.ensureWatermarkVar();
    M.removeMemos();
    const L = M.logs;
    const logFrom = L.length;
    const before = location.pathname;
    const visibleText = () =>
      [...document.querySelectorAll('div, section, p, span')]
        .filter((e) => e.offsetParent !== null && e.children.length <= 3 && /저장|로그인|실패|오류|error/i.test(e.innerText || '') && (e.innerText || '').length < 120)
        .map((e) => e.innerText.trim().replace(/\s+/g, ' '));
    const seenBefore = new Set(visibleText());
    Entry.dispatchEvent('saveWorkspace');
    const t0 = Date.now();
    let msgs = [];
    let toasts = [];
    while (Date.now() - t0 < 30000) {
      await sleep(400);
      toasts = L.slice(logFrom).map((l) => l.text);
      msgs = [...new Set(visibleText().filter((x) => !seenBefore.has(x)))];
      if (toasts.length || msgs.some((m) => /로그인|실패|오류|error|저장(되었|했|완료|됨)/i.test(m)) || location.pathname !== before) {
        await sleep(600);
        toasts = L.slice(logFrom).map((l) => l.text);
        msgs = [...new Set(visibleText().filter((x) => !seenBefore.has(x)))];
        break;
      }
    }
    const all = toasts.concat(msgs);
    const needLogin = all.some((m) => /로그인/.test(m));
    const failed = all.some((m) => /실패|오류|error/i.test(m));
    const res = { name: M.projectName(), url: location.href.split('?')[0], messages: all.slice(0, 8) };
    if (thumb) res.thumbnailScene = wasRedirected() || thumb === scenes()[0] ? thumb.name : null;
    if (location.pathname !== before) res.newUrl = true;
    if (needLogin) {
      res.saved = false;
      res.note = '엔트리에 로그인하지 않아 저장하지 못했습니다. 사용자에게 엔트리에 로그인한 뒤 다시 저장해 달라고 하세요 (로그인은 사용자가 직접).';
    } else if (failed) res.saved = false;
    else if (all.length || res.newUrl) res.saved = true;
    else {
      res.saved = null;
      res.note = '30초 안에 저장 결과 표시를 찾지 못했습니다. 사용자에게 엔트리 화면에서 저장됐는지 확인해 달라고 하세요.';
    }
    return res;
  };

  M.saveEnt = async function (path, name, opts) {
    M.needOffline('.ent 파일 저장');
    opts = opts || {};
    await M.ensureStopped();
    if (name) M.setProjectName(name);
    const ws = M.ws();
    try {
      Entry.stage.handle && Entry.stage.handle.setVisible(false);
      Entry.stage.update();
    } catch (e) {}
    // values that changed since the work was opened (most likely left over from tests)
    if (!M._base) M._base = valueSnapshot();
    const changed = diffValues(M._base);
    let restored = null;
    if (changed.length && opts.restoreValues) {
      applyValues(M._base, changed);
      restored = changed.map((d) => d.name);
    }
    const prevScene = Entry.scene.selectedScene;
    const prevObj = Entry.playground.object;
    const first = opts.scene ? M.findScene(opts.scene) : opts.firstScene !== false ? scenes()[0] : null;
    let switched = false;
    if (first && prevScene !== first) {
      Entry.scene.selectScene(first);
      switched = true;
      await sleep(150);
    }
    M.ensureWatermarkVar();
    M.removeMemos();
    let p;
    let counts;
    try {
      counts = M.saveCounts();
      p = Entry.exportProject();
      p.name = ws._getProjectName();
      await window.ipcInvoke('saveProject', p, path);
    } finally {
      if (switched) {
        try {
          Entry.scene.selectScene(prevScene);
          await sleep(80);
          if (prevObj && prevObj.scene === prevScene) Entry.container.selectObject(prevObj.id);
        } catch (e) {}
      }
    }
    try {
      ws.projectSavedPath = path;
      Entry.stateManager && Entry.stateManager.addStamp();
    } catch (e) {}
    // variables created since open join the baseline with their saved value
    const now = valueSnapshot();
    Object.keys(now.vars).forEach((k) => {
      if (!Object.prototype.hasOwnProperty.call(M._base.vars, k)) M._base.vars[k] = now.vars[k];
    });
    Object.keys(now.lists).forEach((k) => {
      if (!Object.prototype.hasOwnProperty.call(M._base.lists, k)) M._base.lists[k] = now.lists[k];
    });
    const res = { saved: path, name: p.name, openScene: first ? first.name : prevScene && prevScene.name, counts };
    if (restored) res.restoredValues = restored;
    else if (changed.length) {
      res.valuesChanged = publicDiff(changed).slice(0, 30);
      res.valuesNote = `작품을 연 뒤(또는 entry_data로 정한 뒤) 값이 바뀐 변수/리스트 ${changed.length}개가 바뀐 값 그대로 저장됐습니다. 테스트하다 남은 값이면 restore_values:true로 다시 저장하세요. 일부러 바꾼 값이면 entry_data set으로 정해 두면 다음부터 경고하지 않습니다.`;
    }
    return res;
  };
  // Entry's block→Python converter bug: user-function calls can come out without the function's "def" and with
  // arguments renamed to "param1"… Switching back to blocks then fails and Entry empties that object's code.
  // Detect it before switching so no code is lost.
  M.pythonModeIssues = function () {
    const prev = Entry.playground.object;
    const names = Object.values(vc().functions_).map((f) => funcName(f)).filter(Boolean);
    const issues = [];
    allObjects().forEach((o) => {
      let py = '';
      try { py = M.threadsToPython(o) || ''; } catch (e) { issues.push(`${o.name}: 파이썬 변환 실패 (${e.message})`); return; }
      const body = py.split('\n').filter((l) => !/^\s*def\s/.test(l)).join('\n');
      names.forEach((n) => {
        if (body.includes(n + '(') && !py.includes('def ' + n + '(')) issues.push(`${o.name}: 함수 "${n}"의 정의가 빠짐`);
      });
      if (/\bparam\d+\b/.test(body)) issues.push(`${o.name}: 함수 호출 인자가 param 이름으로 바뀜`);
    });
    if (prev) try { Entry.container.selectObject(prev.id); } catch (e) {}
    return [...new Set(issues)];
  };

  M.setCodingMode = async function (mode) {
    await M.ensureStopped();
    if (mode === 'python') {
      const issues = M.pythonModeIssues();
      if (issues.length) fail('엔트리파이썬 모드로 바꾸면 코드가 사라질 수 있어 전환하지 않았습니다 (엔트리 자체 변환기 버그: 사용자 함수 호출이 잘못 변환됨). 블록 모드를 유지하세요.\n- ' + issues.join('\n- '));
    }
    if (M.isOnline()) {
      const m = Entry.getMainWS();
      if (mode === 'python') m.setMode({ boardType: Entry.Workspace.MODE_VIMBOARD, textType: Entry.Vim.TEXT_TYPE_PY, runType: Entry.Vim.WORKSPACE_MODE });
      else m.setMode({ boardType: Entry.Workspace.MODE_BOARD, textType: -1 });
    } else {
      const ws = M.ws();
      ws.handleProgramLanguageModeChanged(mode === 'python' ? 'python' : 'block');
    }
    await sleep(700);
    const mws = Entry.getMainWS();
    const now = mws.getMode() === Entry.Workspace.MODE_VIMBOARD ? 'python' : 'block';
    const alert = M.dismissAlert();
    if (now !== mode) fail(`모드 전환 실패(현재 ${now})` + (alert ? ': ' + alert : ''));
    return { codingMode: now, alert: alert || undefined };
  };

  M.selectObject = function (ref) {
    const o = M.findObject(ref);
    if (o.scene && Entry.scene.selectedScene !== o.scene) Entry.scene.selectScene(o.scene);
    Entry.container.selectObject(o.id);
    return { selected: o.name };
  };

  M.call = async function (fn, args) {
    try {
      const r = await M[fn].apply(M, args || []);
      return { ok: true, result: r };
    } catch (e) {
      return { ok: false, error: e.message, stack: String(e.stack || '').split('\n').slice(0, 4).join('\n') };
    }
  };

  // ---------------------------------------------------------------- keep the id watermark through Python mode
  // Switching Python → blocks makes Entry rebuild every block with fresh ids. We hook Workspace.textToCode,
  // match the rebuilt blocks against the previous ones (type + literal values, LCS) and give a watermark id
  // only to blocks that were watermarked before and are unchanged. Code typed by a person stays unmarked.
  // signature = type + literal params; empty slots (null/undefined) differ between parser output and saved blocks, so skip them
  const blockSig = (b) => b.type + '|' + (b.params || []).filter((p) => p !== null && p !== undefined && typeof p !== 'object').map((p) => String(p)).join(',');
  function flattenBlocks(threads) {
    const out = [];
    (function walk(x) {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (typeof x.type === 'string' && x.type !== 'comment') out.push(x);
      walk(x.params);
      walk(x.statements);
    })(threads);
    return out;
  }
  M.remarkIds = function (oldThreads, newThreads) {
    const a = flattenBlocks(oldThreads), b = flattenBlocks(newThreads);
    if (!a.some((x) => isMarkedId(x.id))) return 0;
    const sa = a.map(blockSig), sb = b.map(blockSig);
    const pairs = [];
    let i0 = 0;
    while (i0 < sa.length && i0 < sb.length && sa[i0] === sb[i0]) { pairs.push([i0, i0]); i0++; }
    let ea = sa.length, eb = sb.length;
    while (ea > i0 && eb > i0 && sa[ea - 1] === sb[eb - 1]) { ea--; eb--; pairs.push([ea, eb]); }
    const n = ea - i0, m = eb - i0;
    if (n > 0 && m > 0 && n * m <= 4e6) {
      // LCS on the changed middle part
      const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = sa[i0 + i] === sb[i0 + j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (sa[i0 + i] === sb[i0 + j]) { pairs.push([i0 + i, i0 + j]); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
        else j++;
      }
    }
    let n2 = 0;
    pairs.forEach(([ia, ib]) => {
      if (!isMarkedId(a[ia].id)) return;
      const nb = b[ib], id = markedId();
      // the parser returns a mix of plain JSON and Entry.Block model instances
      if (typeof nb.set === 'function') nb.set({ id });
      else nb.id = id;
      n2++;
    });
    return n2;
  };

  // ---------------------------------------------------------------- help for browser agents
  // The "Entry MCP 연결" extension also loads this file into online Entry pages, so an agent that can run
  // JavaScript in the page (e.g. Claude in Chrome) can use the same helpers without the MCP server.
  M.help = function () {
    return [
      '엔트리 조작 도우미 window.__entryMcp (Entry MCP 연결 확장이 넣어 둠). 이 페이지의 자바스크립트로 부르고, await가 붙은 것은 기다리세요. 결과는 객체이고, 실패하면 오류 메시지로 이유를 알려 줍니다.',
      '',
      '[보기]',
      "__entryMcp.summary()  작품 요약(장면·오브젝트·변수·코드)",
      "__entryMcp.getScript('오브젝트', 'python')  코드 보기('python' 또는 생략하면 블록 요약)",
      "__entryMcp.blockReference({query:'말하기'})  블록 찾기(py에 엔트리파이썬 문법)",
      "__entryMcp.findUsage('점수')  변수·리스트·신호·함수를 쓰는 곳  /  __entryMcp.unusedData()  안 쓰는 변수·리스트·신호·함수",
      '',
      '[만들기·고치기] 여러 개는 한 번의 자바스크립트 실행에서 차례로 부르세요.',
      "await __entryMcp.dataOp({kind:'variable', action:'add', name:'점수', value:0})  kind: variable|list|message|slide, action: add|set|rename|delete, 리스트는 items:[...]",
      "await __entryMcp.addTextBox({text:'안녕', name:'제목'}, {x:0, y:100})",
      "await __entryMcp.addEmptyObject('이름', {x:0, y:0})",
      "await __entryMcp.addPictureObject([{svg:'<svg viewBox=\"0 0 100 100\">…</svg>', name:'주인공'}], '주인공', {x:0, y:0})  그림을 엔트리 서버에 올려 새 오브젝트로(그림마다 {svg} / {dataUrl} / {base64, type}, png·jpg·bmp·svg, 5MB 이하)",
      "await __entryMcp.addPictures('주인공', {images:[{svg:'…', name:'걷기2'}]})  모양 추가  /  await __entryMcp.replaceAssets('주인공', 'picture', [{ref:'걷기2', image:{svg:'…'}}])  모양 바꾸기",
      "await __entryMcp.addSounds('주인공', {mp3:[{dataUrl:'data:audio/mpeg;base64,…', name:'효과음'}]})  소리 추가(mp3만, 10MB 이하, {base64, name} / {dataUrl} / {url})  /  replaceAssets('주인공', 'sound', [{ref:'효과음', mp3:{…}}])",
      "await __entryMcp.updateObject('제목', {x:10, y:20, size:80, visible:true})",
      "await __entryMcp.setScript({object:'제목', python:'def when_start():\\n    Entry.print(\"안녕\")\\n'})  블록은 blocks:[...], 이어 붙이기는 mode:'append'. 결과의 warnings·created를 꼭 확인",
      "엔트리파이썬: 변수는 명령 없이 점수 = 0, 점수 += 1처럼 쓰고(Entry.set_variable 같은 명령은 없음), 기다리기는 Entry.wait_for_sec(1), 계속 반복은 while True:",
      "await __entryMcp.sceneOp({action:'add', name:'게임'})  add|rename|select|duplicate",
      "await __entryMcp.setCodingMode('python')  또는 'block'",
      '',
      '[실행·확인]',
      'await __entryMcp.run()  /  await __entryMcp.stop()  (정지하면 실행 중 바뀐 값은 처음 값으로 돌아감)',
      '__entryMcp.testMute(true)  테스트 동안 소리 끄기(정지하면 다시 켜짐)  /  await __entryMcp.stepFrames(30)  실행 중 프레임 직접 넘기기(뒤에 일시정지)',
      "__entryMcp.runtimeState({variables:['점수'], objects:['제목']})  지금 값",
      "await __entryMcp.watch({start:true, objects:['공'], props:['x','y'], variables:['점수'], duration_ms:3000})  시간에 따른 변화 요약",
      "await __entryMcp.waitUntil({variable:'점수', op:'>=', value:10}, {maxMs:10000})  조건이 될 때까지 기다리기",
      "__entryMcp.fireSignal('시작')  /  await __entryMcp.fireObjectClick('버튼')  /  __entryMcp.submitAnswer({text:'답'})",
      '키보드 입력은 브라우저의 키 누르기로 하고, 그 전에 __entryMcp.releaseFocus()를 부르세요(글 입력칸에 포커스가 있으면 엔트리가 키를 무시함).',
      '',
      '[주의]',
      "- 저장은 사용자가 원할 때만: await __entryMcp.onlineSave('작품 이름', '썸네일 장면'(생략하면 첫 장면)) (로그인 필요). 공유·게시 같은 계정 활동은 하지 마세요.",
      "- 라이브러리 그림·소리는 엔트리 화면의 '오브젝트 추가하기'로 넣습니다. 사용자 컴퓨터의 파일은 페이지에서 읽을 수 없으니 사용자에게 올려 달라고 하거나, 그림을 svg로 직접 그려 올리세요.",
      '- 엔트리 서버는 올린 그림을 검사해서 부적절한 그림은 받지 않습니다(결과의 rejected). 거부된 그림은 다시 올리지 마세요.',
      '- 실행 결과는 탭이 화면에 보일 때만 정상 속도로 돕니다. 가려져 있으면 stepFrames(n)으로 확인하세요.',
    ].join('\n');
  };

  try {
    const WP = Entry.Workspace && Entry.Workspace.prototype;
    if (WP && WP.textToCode && !WP.__mcpWatermarkHook) {
      WP.__mcpWatermarkHook = true;
      WP.textToCode = function (mode, oldTextType) {
        if (!this.vimBoard || mode !== Entry.Workspace.MODE_VIMBOARD) return;
        const board = this.board;
        const code = board && board.code;
        let before = [];
        try { before = code ? code.toJSON() : []; } catch (e) {}
        const changedCode = this.vimBoard.textToCode(oldTextType);
        if (!code) return;
        try { if (window.__entryMcp && window.__entryMcp.remarkIds) window.__entryMcp.remarkIds(before, changedCode); } catch (e) {}
        code.load(changedCode);
        this.changeBoardCode(code);
        const self = this;
        setTimeout(function () {
          if (code.view) {
            code.view.reDraw();
            self.board.alignThreads();
          }
        }, 0);
      };
    }
  } catch (e) {}

  window.__entryMcp = M;
})();
