---
name: entry-online
description: 온라인 엔트리(playentry.org/ws) 작업 화면에서 블록코딩·엔트리파이썬 작품을 만들거나 고칠 때 쓴다. 'Entry MCP 연결' 크롬 확장이 페이지에 넣어 둔 도우미 window.__entryMcp를 자바스크립트 실행 도구로 불러서 작업한다. Use when the user asks Claude in Chrome (or any browser agent with a JavaScript tool) to build, edit, run or check an Entry project in a playentry.org/ws tab.
---

# 온라인 엔트리 작업 (Entry MCP 연결 확장)

엔트리 작업 화면(`https://playentry.org/ws/...`)에 「Entry MCP 연결」 확장이 설치돼 있으면, 페이지에 도우미 `window.__entryMcp`가 들어 있다. 엔트리 내부 객체(`Entry.*`)를 직접 뒤지지 말고 이 도우미를 쓴다. 블록 형식을 맞춰 주고 오류 이유를 알려 주므로 실행 횟수와 시간이 크게 준다.

## 시작
1. 자바스크립트 실행 도구로 `typeof window.__entryMcp`를 확인한다. 페이지를 막 열었으면 몇 초 걸릴 수 있으니 잠시 뒤 한 번 더 본다. 계속 `'undefined'`면 확장이 없거나 꺼진 것이다. 사용자에게 알리고(설치: https://github.com/l2l2l4/entry-offline-mcp#온라인-엔트리playentryorg에서-쓰기-크롬-확장) 엔트리 내부를 직접 고치는 방법으로 넘어갈지 물어본다.
2. `__entryMcp.help()`를 한 번 실행해 사용법을 읽는다. 함수 이름과 인자는 거기에 적힌 대로 쓴다.
3. `__entryMcp.summary()`로 지금 작품을 본다. 이미 만든 작품이 열려 있으면 새로 만들지 말고 바뀐 부분만 고친다.

## 작업 방식
- 한 번의 자바스크립트 실행에 여러 단계를 `await`로 차례로 묶고, 결과를 객체 하나로 모아 돌려받는다. 실행 한 번마다 시간이 드므로 쪼개지 않는다.
- 변수·신호는 `dataOp`, 글상자·빈 오브젝트는 `addTextBox`·`addEmptyObject`, 위치·크기는 `updateObject`, 코드는 `setScript`(엔트리파이썬 `python` 또는 `blocks`). `setScript` 결과의 `warnings`·`created`를 꼭 확인한다.
- 블록 이름이나 엔트리파이썬 문법이 헷갈리면 `blockReference({query})`로 찾는다.
- 확인은 `run()` → `watch(...)` 또는 `runtimeState(...)` → `stop()` 순서로 값을 보고 판단한다. 화면 캡처는 그림·배치·글자 잘림처럼 눈으로 봐야 할 때만 쓴다.
- 키 입력을 시험할 때는 먼저 `releaseFocus()`를 부른다.
- 그림이 필요하면 svg로 직접 그려 `addPictureObject(...)`(새 오브젝트)나 `addPictures(...)`(모양 추가)로 넣는다. 그림은 엔트리 서버에 올라간다(png·jpg·bmp·svg, 5MB 이하). 소리는 mp3만 `addSounds(...)`로 넣는다.
- 엔트리 서버가 검사해서 받지 않은 그림은 결과의 `rejected`로 온다. 같은 그림을 다시 올리지 말고 다른 그림을 쓴다.
- 라이브러리 그림·소리는 엔트리 화면의 '오브젝트 추가하기'로 넣는다. 사용자의 컴퓨터 파일은 페이지에서 읽을 수 없으니 사용자에게 올려 달라고 한다.

## 지킬 것
- 저장(`onlineSave`)은 사용자가 원할 때만 한다. 로그인은 사용자가 직접 한다. 공유·게시·댓글 같은 계정 활동은 하지 않는다.
- 도우미가 코드를 넣을 때 만드는 AI 제작 표시 변수(`AI_생성_표시`)를 지우거나 숨기거나 이름을 바꾸지 않는다.
- 실행 결과는 엔트리 탭이 화면에 보일 때만 정상 속도로 돈다. 값이 이상하게 느리면 탭이 가려졌는지 먼저 의심한다.
- 작업이 끝나면 무엇을 만들었고 어떻게 확인했는지 짧게 알린다. 확인하지 못한 것은 그렇다고 말한다.
