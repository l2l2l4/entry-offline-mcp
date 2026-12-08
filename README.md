# entry-offline-mcp

[![npm](https://img.shields.io/npm/v/entry-offline-mcp)](https://www.npmjs.com/package/entry-offline-mcp) [![platform-test](https://github.com/l2l2l4/entry-offline-mcp/actions/workflows/platform-test.yml/badge.svg)](https://github.com/l2l2l4/entry-offline-mcp/actions/workflows/platform-test.yml) [![mac-e2e](https://github.com/l2l2l4/entry-offline-mcp/actions/workflows/mac-e2e.yml/badge.svg)](https://github.com/l2l2l4/entry-offline-mcp/actions/workflows/mac-e2e.yml)

**Claude Code, Codex** 같은 AI 에이전트가 내 PC에 설치된 **엔트리 오프라인**(Entry, playentry.org)을 직접 조작해서
**블록코딩 / 엔트리파이썬 작품**을 만들 수 있게 해 주는 MCP 서버입니다.

오브젝트 추가(라이브러리 2천여 개 스프라이트·배경·소리 검색), 직접 그린 이미지 업로드, 엔트리파이썬 → 블록 변환,
블록 JSON 작성, 붓 그리기/채우기, 변수·리스트·신호·함수, 장면(복제 포함), 실행·키 입력·스크린샷으로 테스트, `.ent` 저장/열기까지 지원합니다.
작업은 **실제 엔트리 창에서 실시간으로** 보입니다.

**온라인 엔트리(playentry.org)도 됩니다** (1.5.0~): 크롬 확장 「Entry MCP 연결」을 한 번 설치하면, 같은 도구로 크롬에 열린 온라인 엔트리 작업 화면을 조작하고 내 계정에 저장할 수 있습니다. → [온라인 엔트리에서 쓰기](#온라인-엔트리playentryorg에서-쓰기-크롬-확장)

MCP 서버 없이 크롬 옆 창의 Claude in Chrome에게 시킬 수도 있습니다. → [Claude in Chrome으로 쓰기](#claude-in-chrome으로-쓰기-mcp-서버-없이)

> An MCP server that lets AI agents (Claude, Codex, ...) build Entry (Korean block-coding platform) projects by driving the locally installed Entry offline app (Windows and macOS).

**Quick start** (needs Node.js 22+ and the Entry offline app installed):
```bash
claude mcp add -s user entry -- npx -y entry-offline-mcp          # macOS (terminal)
claude mcp add -s user entry -- cmd /c npx -y entry-offline-mcp   # Windows (cmd)
```
Codex: add `[mcp_servers.entry]` with `command = 'npx'`, `args = ['-y', 'entry-offline-mcp']` to `config.toml` (Windows: `command = 'cmd'`, `args = ['/c', 'npx', '-y', 'entry-offline-mcp']`). Details below (Korean). Tested on Windows 10/11; macOS is verified in CI only; Codex setup is documented but not tested by the author.

## 요구 사항
- Windows 10/11 (실제 테스트 완료)
- macOS: GitHub Actions의 실제 맥(Apple Silicon)에 엔트리 2.1.36을 설치해서 **MCP로 실행 → 작품 생성 → 스크립트 실행 → 스크린샷 → 저장 → 다시 열기**까지 자동 시험을 통과했습니다. 엔트리 맥용 설치 파일이 인텔(x86_64)용이라 Apple Silicon 맥에서는 **Rosetta**가 필요합니다. 사람이 직접 쓰는 실제 맥과 인텔 맥에서는 아직 시험하지 못했습니다.
- 엔트리 오프라인 설치 (playentry.org → 다운로드) (테스트 버전: 2.1.36)
- [Node.js](https://nodejs.org) **22 이상**

## 설치

> 가장 쉬운 방법: Claude Code나 Codex에게 **"https://github.com/l2l2l4/entry-offline-mcp 이 MCP 설치해줘"** 라고 부탁하세요. 설치 후에는 새 대화(세션)를 열어야 엔트리 도구가 보입니다.

### 명령어 없이: Claude 데스크톱 확장 (가장 쉬움)
터미널이 어렵다면 이 방법을 쓰세요. Node.js도 따로 설치할 필요가 없습니다(Claude 데스크톱에 들어 있음).
1. [최신 릴리스](https://github.com/l2l2l4/entry-offline-mcp/releases/latest)에서 `entry-offline-mcp-<버전>.mcpb` 파일을 받습니다.
2. 받은 파일을 **Claude 데스크톱 창에 끌어다 놓고** 설치를 누릅니다.
   (또는 Claude 데스크톱 → 설정 → 확장 → 고급 설정 → 확장 설치에서 파일 선택. Windows에서 파일을 더블클릭하면 "열 앱 선택" 창이 뜰 수 있으니 끌어다 놓기를 권장해요.)
3. 채팅에서 새 대화를 열고 "엔트리로 ○○ 만들어줘"라고 부탁하세요.

엔트리가 기본 위치가 아닌 곳에 있으면 확장 설정에서 실행 파일을 골라 주세요. Claude 데스크톱 전용이라 Claude Code·Codex는 아래 방법을 쓰세요.

### 플러그인으로 설치 (Claude Code · Claude 앱, 1.5.0~)
이 저장소는 플러그인 마켓플레이스이기도 합니다. 플러그인 `entry` 하나에 MCP 서버, 온라인 엔트리 스킬(`entry-online`, Claude in Chrome용), 토큰 절약 스킬(`entry-coding`)이 들어 있습니다.
- **Claude Code:**
  ```
  claude plugin marketplace add l2l2l4/entry-offline-mcp
  claude plugin install entry@entry-offline-mcp
  ```
  MCP 서버(엔트리 도구)와 스킬이 같이 설치됩니다. 첫 실행은 GitHub에서 받느라 10초쯤 걸립니다.
- **Claude 앱(claude.ai · 데스크톱):** 사용자 지정(Customize) → **플러그인** → **추가 → 마켓플레이스 추가**에 `l2l2l4/entry-offline-mcp`를 넣고 `entry`를 설치합니다. 스킬은 계정에 저장돼 채팅·Cowork·Claude in Chrome 옆 창에서 쓰입니다. 플러그인 안의 MCP 서버는 내 컴퓨터에서 도는 Claude Code·Cowork에서만 켜지고 채팅에서는 쓰이지 않으니, 채팅에서 엔트리 도구를 쓰려면 위의 데스크톱 확장(.mcpb)을 설치하세요.
- 이미 아래 방법으로 MCP 서버를 등록했다면 같은 서버가 두 번 뜨니 한쪽만 남기세요. 스킬을 직접 올려 두었다면 그것도 지우세요.

### 명령어로 설치 (Claude Code · Codex 등)
npm에 올라가 있어서 패키지 이름(`entry-offline-mcp`)만으로 설치됩니다.

### Claude Code
**macOS (터미널)**
```bash
claude mcp add -s user entry -- npx -y entry-offline-mcp
```
엔트리가 `/Applications/Entry.app`이 아닌 곳에 있으면 `-e ENTRY_PATH="/경로/Entry.app"`을 붙이세요.

**Windows 명령 프롬프트(cmd)**
```bat
claude mcp add -s user entry -- cmd /c npx -y entry-offline-mcp
```
**Windows PowerShell** (`--`를 따옴표로 감싸야 합니다)
```powershell
claude mcp add -s user entry '--' cmd /c npx -y entry-offline-mcp
```
> Git Bash에서는 `/c`가 경로로 바뀌어 버리므로 cmd 또는 PowerShell에서 실행하세요.
> 첫 실행은 다운로드 때문에 시간이 걸릴 수 있습니다. `claude mcp list`에서 `Connected`가 보이면 완료.

제거: `claude mcp remove entry -s user`

> 새 버전이 나왔는데 반영되지 않으면 `entry-offline-mcp@latest`로 지정해서 다시 등록하거나, `npm config get cache`가 알려 주는 폴더 안의 `_npx` 폴더를 지우고 다시 실행하세요.

### Codex (앱 / CLI)
`config.toml`(Windows: `%USERPROFILE%\.codex\config.toml`, macOS: `~/.codex/config.toml`) 맨 끝에 추가하고 Codex를 다시 시작하세요.
```toml
# Windows
[mcp_servers.entry]
command = 'cmd'
args = ['/c', 'npx', '-y', 'entry-offline-mcp']
startup_timeout_sec = 120
```
```toml
# macOS
[mcp_servers.entry]
command = 'npx'
args = ['-y', 'entry-offline-mcp']
startup_timeout_sec = 120
```
> Codex 설정법은 안내만 드리고 직접 시험해 보지는 못했습니다. 안 되면 이슈로 알려 주세요.

### Claude Desktop 등 다른 MCP 클라이언트
(macOS는 `"command": "npx"`, `"args": ["-y", "entry-offline-mcp"]`)
```json
{
  "mcpServers": {
    "entry": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "entry-offline-mcp"]
    }
  }
}
```

### npm을 쓰지 않고 GitHub 주소로 설치
같은 명령에서 `entry-offline-mcp` 자리에 압축 파일(tarball) 주소를 쓰면 GitHub의 최신 `main`을 받습니다.
```bash
claude mcp add -s user entry -- npx -y https://codeload.github.com/l2l2l4/entry-offline-mcp/tar.gz/refs/heads/main
```
> `npx github:l2l2l4/entry-offline-mcp` 형태가 아니라 압축 주소인 이유: Node 22와 함께 오는 npm 10에서는 `npx github:…` 방식이 `GitFetcher requires an Arborist constructor` 오류로 실패합니다(CI에서 확인). 압축 주소 방식은 npm 버전과 상관없이 되고 Git도 필요 없습니다.

### 직접 받아서 쓰기
```bat
git clone https://github.com/l2l2l4/entry-offline-mcp
cd entry-offline-mcp
npm install
claude mcp add -s user entry -- node "%CD%\src\index.js"
```
Codex는 `config.toml`에 `command = 'node'`, `args = ['<받은 폴더>\src\index.js']`로 등록합니다.

> 같은 엔트리 창을 두 에이전트(예: Claude와 Codex)가 **동시에** 조작하면 꼬이므로 한 번에 하나만 사용하세요.

## 사용법
에이전트에게 그냥 부탁하면 됩니다.
- "엔트리로 별 피하기 게임 만들어줘"
- "엔트리파이썬으로 레이캐스팅 3D 미로 만들어줘"
- "방금 만든 작품 실행해서 테스트하고 저장해줘"

에이전트는 먼저 `entry_guide` 도구로 사용 설명서([GUIDE.md](GUIDE.md))를 읽고 작업합니다. 새 작품을 만들거나 연출을 다듬을 때는 사람이 만든 작품 30개를 분석한 스타일 지침([GUIDE_STYLE.md](GUIDE_STYLE.md), `entry_guide`의 `topic:"style"`)도 읽습니다. 프롬프트를 지원하는 앱에서는 `human_style` 프롬프트로 직접 부를 수 있습니다.

- MCP가 엔트리를 **원격 디버깅 포트를 켠 상태로** 실행해야 조작할 수 있습니다. 엔트리를 직접 켜 둔 상태라면 `entry_launch(restart=true)`로 다시 실행합니다(저장 안 된 작업은 미리 저장하세요).
- 작업하는 동안 엔트리 창을 직접 클릭/편집하면 서로 꼬일 수 있으니 지켜보기만 하세요.
- 처음 실행할 때 작업 폴더 `문서\EntryMCP\`(projects / images / sounds / screenshots / json)를 자동으로 만듭니다.

## 온라인 엔트리(playentry.org)에서 쓰기 (크롬 확장)
엔트리 오프라인 앱 대신 **크롬에 열린 온라인 엔트리 작업 화면**을 AI가 조작합니다. 확장은 AI 계정에 로그인하지 않습니다. 이미 쓰고 있는 Claude Code·Claude 데스크톱·Codex가 위에서 설치한 이 MCP 서버를 거쳐 조작하므로, 각 앱의 로그인과 요금제를 그대로 씁니다.
```
Claude · Codex ⇄ (MCP) ⇄ entry-offline-mcp ⇄ (127.0.0.1 WebSocket) ⇄ 크롬 확장 「Entry MCP 연결」 ⇄ playentry.org/ws 탭
```

### 설치 (한 번만, 1분)
1. 위 방법으로 이 MCP 서버를 설치합니다(이미 했다면 건너뛰세요).
2. AI에게 **"온라인 엔트리에 연결해줘"**라고 말합니다. 확장이 없으면 확장 폴더(`문서\EntryMCP\chrome-extension`)와 크롬 확장 관리 화면(`chrome://extensions`)이 열립니다.
3. 확장 관리 화면 오른쪽 위 **개발자 모드**를 켜고 → **압축해제된 확장 프로그램을 로드합니다** → 열린 폴더를 고릅니다.
4. 다시 "온라인 엔트리에 연결해줘"라고 하면 끝입니다. 엔트리 탭이 없으면 새 작품 화면을 열어 줍니다.

크롬 116 이상과 마이크로소프트 엣지에서 동작합니다(엣지는 `edge://extensions`, 왼쪽 아래 개발자 모드). MCP 서버가 새 버전이 되면 확장 폴더도 자동으로 바뀌니, 확장 관리 화면에서 「Entry MCP 연결」의 새로고침(↻)만 눌러 주세요.

### 쓰는 법
- "온라인 엔트리에서 별 피하기 게임 만들어줘"
- "이 작품(https://playentry.org/ws/…) 열어서 점프 버그 고쳐줘"
- "내 컴퓨터의 ○○.png로 주인공 만들어줘" → 엔트리 화면의 「파일 올리기」와 같은 방법으로 엔트리 서버에 올려서 넣습니다. 그림은 png·jpg·bmp·svg(5MB 이하), 소리는 mp3(10MB 이하, wav 등은 mp3로 바꿔서 올림)입니다. 엔트리 서버가 검사해서 받지 않은 그림은 넣지 않고 알려 줍니다.
- "저장해줘" → 엔트리에 로그인돼 있으면 내 계정에 저장합니다(로그인은 직접 해 주세요). 새 작품은 새 탭에서 만들어서 열려 있던 작품을 덮어쓰지 않습니다.

### Claude in Chrome으로 쓰기 (MCP 서버 없이)
확장은 엔트리 작업 화면에 조작 도우미 `window.__entryMcp`도 넣어 둡니다(MCP 도구가 쓰는 것과 같은 코드). 그래서 MCP 서버나 Claude 데스크톱 없이, 크롬 옆 창의 **Claude in Chrome**에게 바로 시킬 수 있습니다. Claude가 페이지의 자바스크립트로 도우미를 불러 변수·오브젝트·코드를 만들고, 실행해서 값으로 확인합니다.
1. 확장 설치: MCP 서버를 쓰지 않는다면 [최신 릴리스](https://github.com/l2l2l4/entry-offline-mcp/releases/latest)에서 `entry-mcp-extension.zip`을 받아 압축을 풀고, 위 설치의 3번처럼 그 폴더를 로드합니다. MCP로 이미 설치했다면 그대로 쓰면 됩니다.
2. 엔트리 작업 화면(https://playentry.org/ws/new)을 엽니다.
3. Claude가 도우미를 알게 해 줍니다. 알려 주지 않으면 Claude는 엔트리 내부를 직접 뒤져서 훨씬 느립니다. 둘 중 하나를 쓰세요.
   - **스킬 받기 (한 번만):** 위 [플러그인으로 설치](#플러그인으로-설치-claude-code--claude-앱-150)로 플러그인 `entry`를 설치하거나, 릴리스의 `entry-online-skill.zip`을 claude.ai의 **사용자 지정(Customize) → 스킬 → + → 스킬 업로드**로 올립니다. 그다음부터는 "엔트리에서 점수 게임 만들어줘"라고만 하면 됩니다. 옆 창이 스킬을 쓰는 것은 요금제에 따라 다를 수 있습니다(옆 창이 Cowork로 도는 요금제).
   - **시작 문장 붙여 넣기:** 확장 아이콘 → **시작 문장 복사** → Claude in Chrome 옆 창에 붙여 넣고, 뒤에 만들 작품을 적습니다.

### 안전장치
- 확장은 **엔트리 작업 화면(`https://playentry.org/ws/…`) 탭 하나**에만, 정해진 명령(코드 실행, 키·마우스 입력, 화면 캡처)만 전달합니다. 다른 사이트와 다른 탭은 건드리지 않습니다.
- AI가 조작하는 동안 크롬 위쪽에 **"디버깅을 시작했습니다"** 알림 줄이 보입니다. 거기서 **취소**를 누르면 바로 멈추고, 확장 아이콘을 눌러 다시 허용할 때까지 조작하지 않습니다. AI 앱을 닫으면 연결도 풀립니다.
- MCP 서버는 내 컴퓨터 안(127.0.0.1)에서만 연결을 받고, 이 확장(고정 ID)에서 온 연결만 받습니다.
- 작품 공유·게시·댓글 같은 계정 활동은 하지 않도록 AI에게 안내합니다.

### 아직 안 되는 것
- **라이브러리 검색**: 엔트리 오프라인 앱에 들어 있는 목록을 쓰므로 오프라인 앱이 설치돼 있어야 합니다.
- **작품에 이미 들어 있는 소리를 mp3로 바꾸기**(`convert_sounds`): 새로 넣는 소리는 mp3로 바꿔서 올리니 문제없습니다.
- **.ent 파일 열기·저장**: 온라인에서는 엔트리 서버에 저장합니다. .ent 파일은 엔트리 화면의 「오프라인 작품 불러오기」를 쓰세요.
- 엔트리 탭이 다른 탭에 가려지거나 창이 최소화되면 크롬이 실행을 멈추거나 느리게 합니다. 실행 테스트 중에는 엔트리 탭을 띄워 두세요(그럴 때는 AI가 결과에서 경고를 받습니다).
- 로그인한 상태의 저장은 개발자가 아직 직접 시험하지 못했습니다(로그인 안 된 상태에서 "로그인 후 이용" 안내를 받는 것까지 확인). 문제가 있으면 이슈로 알려 주세요.

## 도구 목록
| 분류 | 도구 |
|---|---|
| 시작/상태 | `entry_guide`, `entry_launch`(오프라인 앱 / `target:"online"` 온라인 탭), `entry_status`, `entry_logs` |
| 작품 | `entry_project`(새로/열기/저장(검증·안 쓰는 파일 정리)/이름/JSON), `entry_get_project`, `entry_scene` |
| 오브젝트 | `entry_search_assets`, `entry_preview_assets`, `entry_add_object`, `entry_update_object`, `entry_object_op`, `entry_object_assets`(모양·소리 추가·삭제·제자리 교체, wav→mp3, 끊긴 참조 검사) |
| 코드 | `entry_set_script`(파이썬/블록, 자동 백업·되돌리기), `entry_get_script`, `entry_find_usage`(사용처 찾기), `entry_define_function`, `entry_data`, `entry_block_reference`, `entry_set_coding_mode` |
| 실행/검증 | `entry_run`(조건 기다리기), `entry_input`(키·마우스·대답·신호, 받은 스크립트 확인), `entry_screenshot`(프레임 시트), `entry_runtime_state`(소리 재생 기록), `entry_watch`(시간에 따른 값 변화) |
| 고급 | `entry_eval_js` |

## 환경변수 (선택)
| 변수 | 기본값 | 설명 |
|---|---|---|
| `ENTRY_PATH` | 자동 탐색 (Windows `C:\entry\Entry.exe` 등, macOS `/Applications/Entry.app`, `~/Applications/Entry.app`) | 엔트리 실행 파일, 그 폴더, 또는 macOS `.app` 경로 |
| `ENTRY_DEBUG_PORT` | `9333` | 원격 디버깅 포트 |
| `ENTRY_MCP_HOME` | `문서\EntryMCP` | 작업 폴더 |
| `ENTRY_ASAR` | Windows: 엔트리 폴더의 `resources\app.asar`, macOS: `Entry.app/Contents/Resources/app.asar` | 내장 리소스 DB 위치 |
| `ENTRY_FFMPEG` | 엔트리 앱에 들어 있는 ffmpeg → PATH의 ffmpeg | 소리를 mp3로 바꿀 때 쓸 ffmpeg 경로 |
| `ENTRY_TARGET` | `offline` | `online`이면 처음부터 온라인 엔트리 탭을 조작 |
| `ENTRY_ONLINE` | `1` | `0`이면 온라인용 로컬 포트(127.0.0.1:9334~9338)를 열지 않음 |

예: `claude mcp add -s user entry -e ENTRY_PATH="D:\Entry\Entry.exe" -- cmd /c npx -y entry-offline-mcp`

> ⚠️ 엔트리 자체 버그: 사용자 함수(특히 반복문 안에서 호출되는 함수)가 있는 작품을 엔트리파이썬 모드로 바꾸면 함수 호출이 `param1` 등으로 잘못 변환되고, 블록 모드로 돌아올 때 그 오브젝트의 코드가 사라질 수 있습니다. `entry_set_coding_mode`는 이런 작품을 미리 검사해서 파이썬 모드 전환을 막습니다. 엔트리 화면에서 직접 바꿀 때도 주의하세요.

## 동작 방식
```
AI 에이전트(Claude Code · Codex 등) ⇄ (MCP, stdio) ⇄ entry-offline-mcp ⇄ (Chrome DevTools Protocol) ⇄ 엔트리 오프라인(Electron)
```
- `src/index.js` MCP 도구 · `src/cdp.js` DevTools 연결 · `src/bridge.js` 엔트리 안에 주입되는 헬퍼 · `src/assets.js` 내장 리소스 검색 · `src/launcher.js` 실행 · `src/entfile.js` .ent 파일 검사·정리 · `src/audio.js` mp3 변환 · `src/online.js` 온라인 엔트리 연결(확장과 통신) · `extension/` 크롬 확장
- 온라인에서는 확장이 같은 DevTools 명령을 `chrome.debugger`로 엔트리 탭에 전달하므로, 오프라인과 같은 도구·헬퍼를 그대로 씁니다.

엔트리 내부 API를 사용하므로 엔트리 버전이 바뀌면 일부 기능이 동작하지 않을 수 있습니다.
엔트리 프로그램/리소스는 포함하지 않으며, 사용자 PC에 설치된 엔트리를 그대로 사용합니다.
이 프로젝트는 엔트리(커넥트재단)와 관련 없는 비공식 프로젝트입니다.

## 라이선스
MIT
