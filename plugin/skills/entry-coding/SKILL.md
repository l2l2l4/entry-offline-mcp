---
name: entry-coding
description: 엔트리(Entry) MCP 도구(entry_launch, entry_run, entry_screenshot, entry_get_project 같은 entry_* 도구)로 블록코딩·엔트리파이썬 작품을 만들거나 고칠 때, 필요 없는 스크린샷과 큰 JSON으로 토큰을 낭비하지 않도록 가벼운 방법부터 쓰는 규칙. Use whenever a task calls any entry_* tool of the Entry MCP server (entry-offline-mcp).
---

# 엔트리 MCP 토큰 절약 사용법

엔트리 MCP의 `entry_*` 도구는 실행 결과를 이미지(스크린샷)와 큰 JSON(전체 상태·전체 코드)으로 돌려줄 수 있어서, 자주 부르면 토큰이 빠르게 쌓인다. 아래 순서로 가장 가벼운 방법부터 쓴다.

## 1. `entry_guide`는 세션 중 한 번만
분량이 크다. 이번 세션에서 이미 읽었다면 다시 부르지 말고 기억한 내용을 쓴다.

## 2. `entry_run` / `entry_input`은 기본값(가벼움)을 그대로
두 도구 모두 기본값이 `screenshot=false, state=false`다(오류·경고 로그는 늘 포함). 필요할 때만 켠다.
- 변수·오브젝트 위치 같은 **값**을 확인해야 함 → `state=true`
- 그림 배치나 애니메이션을 **눈으로** 확인해야 함 → `screenshot=true`
- 둘 다 필요 없으면(오류만 확인) 기본값 그대로 부른다.

고치고 → 실행하고 → 확인하는 반복을 여러 번 돌릴 때는 매번 스크린샷을 찍지 말고, 마지막 확인처럼 중요한 단계에서만 이미지로 본다.

## 3. 스크린샷은 `target='stage'`가 기본
`entry_screenshot`의 `target='window'`(편집기 전체 창)는 `'stage'`(무대만)보다 이미지가 훨씬 크다. 블록 편집기 화면 자체를 봐야 할 때만 쓴다.

## 4. 작품·코드 조회는 범위를 좁힌다
- `entry_get_project`에서 코드가 필요 없으면 `scripts`를 생략한다(기본값 `'none'`).
- 특정 오브젝트만 보면 되면 `object`로 좁힌다.
- `entry_get_script`의 `format='raw'`(엔트리 원본 JSON)는 `'blocks'`(간단한 형식)로 안 될 때만 쓴다.

## 5. `entry_eval_js`는 결과를 작게
다른 도구로 안 될 때만 쓰고, 꼭 필요한 값만 `return`한다(객체 전체를 돌려주지 않기).

## 6. 호출 수 줄이기 (가장 큰 절약)
도구를 한 번 부를 때마다 대화 전체를 다시 읽으므로 호출 횟수가 곧 토큰이다.
- 2개 이상 만들거나 바꿀 때는 한 번에: `entry_data {entries:[...]}`, `entry_add_object {objects:[...]}`, `entry_update_object {updates:[{object, props}]}`, `entry_set_script {scripts:[{object, python}]}` (최대 50개, 실패한 항목만 error).
- 움직임·모양·값이 시간에 따라 어떻게 바뀌는지는 `entry_eval_js`로 반복문을 짜지 말고 `entry_watch`(start, objects, props, variables, duration_ms)로 한 번에 요약받는다.
- 조건이 될 때까지 기다릴 때는 `entry_run`의 `until`을 쓴다(상태를 여러 번 조회하지 않기).
