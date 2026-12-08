'use strict';
const $ = (id) => document.getElementById(id);
const ask = (msg) => chrome.runtime.sendMessage(msg);

async function render() {
  const st = await ask({ type: 'popupStatus' });
  if (!st || st.error) {
    $('srv').textContent = '오류: ' + ((st && st.error) || '응답 없음');
    return;
  }
  $('enabled').checked = st.enabled;
  $('ver').textContent = '확장 버전 ' + st.version;
  const srv = st.servers.length;
  $('srvDot').className = 'dot' + (srv ? ' on' : '');
  $('srv').textContent = srv ? `MCP 서버 연결됨 (포트 ${st.servers.join(', ')})` : 'MCP 서버를 아직 찾지 못했습니다';

  const using = st.tabs.find((t) => t.tabId === st.attached);
  $('tabDot').className = 'dot' + (using ? ' on' : st.tabs.length ? ' mid' : '');
  $('tab').textContent = using ? 'AI가 조작 중: ' + (using.title || '엔트리') : st.tabs.length ? `엔트리 작업 탭 ${st.tabs.length}개 열림` : '엔트리 작업 화면 탭이 없습니다';

  const act = $('actions');
  act.textContent = '';
  if (!st.tabs.length) {
    const b = document.createElement('button');
    b.textContent = '엔트리 만들기 화면 열기';
    b.onclick = async () => {
      await ask({ type: 'openEntry' });
      render();
    };
    act.appendChild(b);
  } else if (st.activeTab && st.activeTab !== st.attached) {
    const b = document.createElement('button');
    b.textContent = '지금 보고 있는 탭을 AI에 연결';
    b.onclick = async () => {
      await ask({ type: 'useTab', tabId: st.activeTab });
      render();
    };
    act.appendChild(b);
  }

  $('help').innerHTML = srv
    ? 'Claude나 Codex에게 <code>온라인 엔트리에 연결해서 ○○ 만들어 줘</code>라고 말하면 됩니다.'
    : 'Claude Code·Claude 데스크톱·Codex로 쓸 때는 <b>entry-offline-mcp</b>가 연결돼 있어야 합니다. AI에게 <code>온라인 엔트리에 연결해 줘</code>라고 말하면 서버가 켜지고, 이 창이 30초 안에 자동으로 찾습니다.';
}

// Claude in Chrome (or another browser agent) has no MCP server here: the user tells it about the page helper
const START_PROMPT =
  "이 엔트리 작업 화면에는 'Entry MCP 연결' 확장이 넣어 둔 도우미 window.__entryMcp가 있어. " +
  '엔트리 내부(Entry 객체)를 직접 건드리지 말고, 자바스크립트 실행 도구로 먼저 __entryMcp.help()를 실행해서 사용법을 읽은 다음 그 도우미로 작업해 줘. ' +
  '다 만들면 실행해서 값으로 확인해 줘. 만들 작품: ';
$('copyPrompt').onclick = async () => {
  let ok = false;
  try {
    await navigator.clipboard.writeText(START_PROMPT);
    ok = true;
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = START_PROMPT;
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand('copy'); } catch (e2) {}
    ta.remove();
  }
  $('copied').textContent = ok ? '복사했어요' : '복사하지 못했어요';
};

$('enabled').onchange = async (e) => {
  await ask({ type: 'setEnabled', enabled: e.target.checked });
  render();
};
render();
setInterval(render, 2000);
