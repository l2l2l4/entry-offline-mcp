# Entry MCP 가이드 (AI 에이전트용: Claude, Codex 등)

사용자 PC에 설치된 **엔트리 오프라인 앱**을 직접 조작해 작품을 만든다. 블록 변환·파이썬 변환·실행·저장은 모두 엔트리 앱 자체 기능을 그대로 쓰므로, 결과물은 사람이 엔트리에서 만든 작품과 같다. 모든 작업은 사용자가 보고 있는 **실제 엔트리 창에서 실시간으로** 일어난다.

## 0. 먼저 지킬 것 (사용자 작업 보호)
- `entry_project new/open`, `entry_launch {restart:true}`는 **현재 열린 작품을 버린다.** 사용자가 만들던 작품일 수 있으면 먼저 물어보거나 `entry_project save`로 저장한 뒤 진행.
- 작은 수정은 작품을 새로 만들지 말고 **열린 작품을 그대로 고친다** (`entry_set_script`로 해당 오브젝트 코드만 교체, `entry_update_object`로 속성만 변경). 구조가 크게 바뀔 때만 새로 만든다.
- 작업 중 사용자가 엔트리 창을 직접 조작하면 서로 꼬일 수 있다. 같은 엔트리 창을 두 에이전트가 동시에 조작하지 않는다.
- `entry_eval_js`는 다른 도구로 안 될 때만 쓴다(엔트리 내부를 직접 바꿀 수 있음).

## 1. 작업 폴더 (MCP 첫 실행 시 자동 생성)
`문서\EntryMCP\` (환경변수 `ENTRY_MCP_HOME`으로 변경 가능)
- `projects\` 저장한 .ent / `images\` 사용할 이미지 / `sounds\` 사용할 소리 / `screenshots\` 캡처 / `json\` 내보낸 JSON
- 도구에 **상대경로**를 주면 이 폴더 기준. `entry_project save`는 path 생략 시 `projects\<작품이름>.ent`.
- 실제 경로는 `entry_status`의 `workspace`에서 확인.
- 직접 그린 이미지(SVG/PNG)를 `images\`에 저장하고 `entry_add_object {source:"image", image_paths:[...]}`로 오브젝트로 쓸 수 있다. 여러 파일 = 모양 여러 개.

## 2. 기본 작업 흐름
**먼저 확인: 새로 만드는 일인가, 이미 있는 작품을 고치는 일인가?** 고치는 일이면 아래 1~7번의 `entry_project new`부터 다시 하지 말고 이렇게 한다.
- 열려 있는 작품이 대상이면 그대로 두고, 저장된 파일이면 `entry_project {action:"open", path}`로 연다. `new`는 현재 작품을 버린다(저장 안 하면 사라짐).
- **바뀐 오브젝트만 고친다.** 위치·크기·레이어·현재 모양은 `entry_update_object`, 코드는 `entry_set_script`(그 오브젝트만 교체, 이어 붙이려면 `mode:"append"`), 모양·소리는 `entry_object_assets`, 변수·리스트는 `entry_data`.
- 모양·소리 파일을 바꿀 때는 **지웠다 다시 넣지 말고** `entry_object_assets {action:"replace_picture"|"replace_sound", object, name, files:[새파일]}`(여러 개는 `replacements:[{name, file}]`)를 쓴다. id와 이름이 그대로라 그 모양·소리를 쓰는 블록이 끊기지 않고, 다시 열지 않아도 화면에 바로 반영된다. 지우고 다시 넣으면 id가 바뀌어 블록이 아무것도 가리키지 않게 된다(오류도 안 남). 끊긴 참조는 `{action:"check_refs"}`(object 생략 = 작품 전체)로 찾는다.
- 다른 장면에 있는 오브젝트도 그대로 고치면 된다(모양·소리 추가/삭제/교체, 현재 모양, 레이어). MCP가 그 장면으로 잠깐 바꿔 작업하고 원래 장면으로 돌아온다.
- 숫자로 끝나는 모양 이름(`proc2`)은 엔트리가 번호를 다시 매길 수 있다. MCP가 요청한 이름을 되돌려 놓고, 겹쳐서 못 쓰면 결과의 `renamed`로 실제 이름을 알려 준다.
- 고친 뒤 `entry_run` + `entry_screenshot`으로 해당 부분만 확인하고 `entry_project save`.
- 처음부터 다시 만들어도 되는 경우: 오브젝트 구성 자체를 크게 바꿀 때, 또는 사용자가 새로 만들자고 했을 때. 그때도 다시 만들기 전에 현재 작품을 먼저 저장해 둔다.
- 오브젝트가 아주 많거나 이미지가 큰 작품은 엔트리 창이 꺼질 수 있다. 중간중간 저장하고, 대량 작업은 나눠서 한다.

1. `entry_launch` → 연결. (새로 설치한 엔트리를 처음 켜면 뜨는 "만들기 환경 선택(기본형/교과형)" 대화상자는 MCP가 **기본형**으로 진행하고 `notes`에 알려 준다. 사용자에게 말해 줄 것.) 엔트리를 사용자가 직접 켜 둔 상태면 디버깅 포트가 없어 연결이 안 되므로 재시작이 필요하다(§0 확인). 작품 복구 대화상자가 뜨면 사용자에게 물어보고 `recovery` 지정.
2. (새 작품일 때만) `entry_project {action:"new", name, empty:true}` → 빈 작품 (empty 생략 시 기본 엔트리봇 포함). 이미 만든 작품을 고치는 중이면 이 단계를 건너뛴다(위 참고).
3. 에셋: `entry_search_assets` → (`entry_preview_assets`로 눈으로 확인) → `entry_add_object`
   - 배경은 `kind:"background"`로 검색해서 추가 (자동으로 맨 뒤 + 잠금)
   - 글상자(`source:"textbox"`)로 제목/점수/안내문 UI 구성
4. 데이터: `entry_data`로 변수(초기값, 무대 표시 여부/위치), 리스트(items), 신호. 이미 있는 리스트 내용 전체 교체는 `{kind:"list", action:"set", name, items:[...]}` (수천 칸도 가능).
   - 여러 사람이 같은 값을 쓰는 **실시간 변수/리스트**는 `real_time:true`(전역만), 서버에 값을 남기는 **공유 변수**는 `is_cloud:true`. 둘 다 엔트리 서버에 저장되므로 오프라인 앱에서는 실행 중 값이 바뀌지 않는다(실시간) — 이 부분은 오프라인에서 검증할 수 없으니 사용자에게 엔트리 웹에 올려 확인하라고 알린다.
5. 코드: `entry_set_script` (python 또는 blocks). **결과의 warnings / created를 반드시 확인.**
   - **여러 개는 한 번에**: `entry_data {entries:[...]}`, `entry_add_object {objects:[...]}`, `entry_update_object {updates:[{object, props}, ...]}`, `entry_set_script {scripts:[{object, python}, ...]}`. 각 항목은 단일 호출 인자와 같은 형식이고, 실패한 항목만 `error`로 나온다. 도구를 한 번 부를 때마다 대화 전체를 다시 읽으므로 호출 수를 줄이는 것이 토큰을 가장 많이 아낀다.
6. 검증: `entry_run` (필요할 때만 `screenshot`·`state`) → `entry_input`(키/클릭/대답 입력) → `entry_runtime_state` / `entry_watch` → 문제 수정 반복
7. `entry_project {action:"save"}` → 저장. 최종 화면은 `entry_screenshot {save_as}`로 남길 수 있음.

## 2-1. 온라인 엔트리 (playentry.org)
사용자가 온라인 엔트리에서 작업하길 원하면 `entry_launch {target:"online"}`. 사용자의 크롬에 열린 엔트리 작업 화면(`https://playentry.org/ws/…`) 탭을 크롬 확장 「Entry MCP 연결」로 조작한다(사용자가 로그인한 계정 그대로). 이후 모든 도구는 그 탭에 적용된다. 오프라인 앱으로 돌아가려면 `entry_launch {target:"offline"}`.
- 결과가 `connected:false`면 `steps`(확장 설치 순서)와 `extensionFolder`를 사용자에게 그대로 안내한다. 설치는 한 번뿐이고, 설치 뒤 다시 `entry_launch {target:"online"}`.
- 엔트리 탭이 없으면 새 작품 화면을 연다. 사용자의 기존 온라인 작품은 `url:"https://playentry.org/ws/<작품id>"`로 연다.
- `entry_project new`는 **새 탭**에 새 작품을 연다(열려 있던 작품은 그대로). `import_json`은 지금 탭의 작품을 바꾸므로, 저장된 작품 탭이면 저장 시 그 작품을 덮어쓴다.
- `entry_project save`(path 없이)는 엔트리 서버에 사용자 계정으로 저장한다. **사용자가 저장을 원할 때만.** `saved:false` + 로그인 안내면 사용자에게 로그인해 달라고 한다(로그인은 사용자가 직접). `saved:null`이면 화면에서 저장됐는지 사용자에게 확인해 달라고 한다.
- 온라인 작품의 썸네일은 저장할 때 **첫 장면**의 무대 화면이다. 다른 장면(타이틀 등)을 썸네일로 하려면 `entry_project {action:"save", scene:"타이틀"}`(결과의 `thumbnailScene`으로 확인).
- 그림·소리는 라이브러리만: `entry_search_assets` → `entry_add_object {source:"library"}`, `entry_object_assets {library_ids}`. 내 컴퓨터 파일(`image_paths`, `files`, `replace_*`, `convert_sounds`)과 `.ent` 열기는 온라인에서 안 된다 — 필요하면 사용자에게 엔트리 화면에서 직접 올려 달라고 한다.
- 결과에 `warning`(엔트리 탭이 화면에 보이지 않음)이 있으면 크롬이 실행을 멈추거나 느리게 하므로, 실행·입력 테스트 전에 엔트리 탭을 앞에 띄워 달라고 사용자에게 말한다.
- 작품 공유·게시·댓글·좋아요 같은 계정 활동은 하지 않는다. `entry_eval_js`로 엔트리 사이트의 다른 기능(서버 요청 등)을 쓰지 않는다.
- 오류에 "AI 조작이 꺼져 있습니다"가 나오면 사용자가 크롬의 디버깅 알림 줄에서 취소했거나 확장에서 끈 것이다. 다시 켜 달라고 부탁하고, 켜기 전에는 다시 시도하지 않는다.

## 3. 무대 / 좌표 / 속성
- 무대 480×270. x: -240(왼쪽)~240(오른쪽), y: -135(아래)~135(위). 중심 (0,0).
- `rotation`(방향) 기본 0 = 그림 원래 각도. `direction`(이동 방향) 기본 90 = 오른쪽, 0 = 위.
- `rotateMethod`: free(360°회전) / vertical(좌우 뒤집기만 – 좌우로 걷는 캐릭터에 적합) / none.
- `size` = 엔트리 '크기' 값 = (보이는 너비 + 보이는 높이) / 2 픽셀. **새로 추가한 이미지는 엔트리가 (너비+높이)≈200px이 되게 자동 조정**한다. 원본 픽셀 크기 그대로 쓰려면 `props:{scale:1}` (480×270 그림 → 무대 꽉 참).
- 라이브러리 스프라이트는 보통 `size` 30~80 정도로 줄여야 보기 좋다.
- `layer`: 0이 맨 앞. 배경은 맨 뒤.
- 글상자 props: `text`, `fontSize`, `color`, `bgColor`, `lineBreak`, `width`/`height`, `textAlign`. 글이 길면 무대 밖으로 잘리므로 짧게 쓰거나 여러 글상자로 나눈다.
- 글상자 기준점: 줄바꿈(`lineBreak`)이 꺼져 있으면 x가 **왼쪽 끝**이고 폭이 글에 맞춰 저절로 바뀐다. 켜져 있으면 x가 **가운데**이고 폭이 고정이라, 나중에 더 긴 글을 쓰면 잘린다(폭을 넉넉히 정해 둔다).
- 실행 후 정지하면 오브젝트는 실행 전 상태로 되돌아간다. 초기 위치/모양은 `entry_update_object`로 정하거나 시작 스크립트에서 설정.

## 4. 엔트리파이썬으로 코드 작성 (권장: 짧고 정확)
`entry_set_script {object, python}` – 엔트리 자체 변환기가 블록으로 바꾼다. `import Entry`는 생략 가능.
`mode:"replace"`(기본)는 그 오브젝트의 코드 전체를 교체, `"append"`는 덧붙임.

```python
점수 = 0            # 전역 변수 (대입하면 자동 생성)

def 점프(높이):       # 사용자 함수 (일반 함수만, 반환값 없음)
    Entry.add_y(높이)

def when_start():                    # 시작하기 버튼
    Entry.set_xy(0, -90)
    while True:                      # 계속 반복 (한 바퀴 = 한 프레임)
        if Entry.is_key_pressed("left"):
            Entry.add_x(-6)
        if Entry.is_touched("edge"):  # 벽 (블록 값 wall)
            Entry.bounce_on_edge()
        if Entry.is_touched("적"):    # 다른 오브젝트 이름
            Entry.send_signal("게임오버")
            Entry.stop_code("all")

def when_press_key("space"):          # 키: "a"~"z","0"~"9","space","enter","up","down","left","right"
    점수 += 1
    점프(30)

def when_get_signal("게임오버"):
    Entry.start_scene("게임오버 장면")

def when_make_clone():                # 복제본 생성 시
    Entry.set_x(random.randint(-200, 200))
    Entry.show()
```

### 이벤트 함수
| 파이썬 | 블록 |
|---|---|
| `def when_start():` | 시작하기 버튼 클릭 |
| `def when_press_key("a"):` | 키를 눌렀을 때 |
| `def when_click_mouse_on():` / `when_click_mouse_off()` | 마우스 클릭 / 해제 |
| `def when_click_object_on():` / `when_click_object_off()` | 이 오브젝트 클릭 / 해제 |
| `def when_get_signal("신호"):` | 신호를 받았을 때 |
| `def when_start_scene():` | 장면이 시작되었을 때 |
| `def when_make_clone():` | 복제본이 처음 생성되었을 때 |

이벤트 이름을 틀리면(예: `def when_scene_start():`) 엔트리는 오류 없이 **일반 함수**로 만들어 저절로 실행되지 않는다. MCP가 warnings로 맞는 이름을 알려 준다. 장면 시작은 `when_start_scene`.

### 자주 쓰는 명령 (모두 `Entry.` 접두)
- 흐름: `wait_for_sec(초)`, `for i in range(n):`, `while True:`, `while 조건:`, `break`, `wait_until(조건)`, `stop_code("all"|"self"|"this"|"others")`, `start_again()`
- 복제: `make_clone_of("self"|"오브젝트")`, `remove_this_clone()`, `remove_all_clone()`
- 움직임: `move_to_direction(n)`, `add_x(n)`, `add_y(n)`, `set_x(x)`, `set_y(y)`, `set_xy(x, y)`, `add_xy_for_sec(dx, dy, 초)`, `set_xy_for_sec(x, y, 초)`, `move_to("오브젝트"|"mouse_pointer")`, `move_to_for_sec("오브젝트", 초)`, `add_rotation(각)`, `set_rotation(각)`, `add_direction(각)`, `set_direction(각)`, `look_at("오브젝트"|"mouse_pointer")`, `move_to_degree(거리, 각도)`, `bounce_on_edge()`
- 생김새: `show()`, `hide()`, `print("말")`, `print_for_sec("말", 초)`, `clear_print()`, `change_shape("모양이름")`, `change_shape_to("next"|"prev")`, `add_effect("color"|"brightness"|"transparency", n)`, `set_effect(효과, n)`, `clear_effect()`, `add_size(n)`, `set_size(n)`, `flip_vertical()`(좌우), `flip_horizontal()`(상하), `send_layer_to("front"|"forward"|"backward"|"back")`
- 붓: `stamp()`, `start_drawing()`, `stop_drawing()`, `set_brush_color_to("#ff0000")`, `set_brush_size(n)`, `add_brush_size(n)`, `set_brush_color_to_random()`, `set_brush_transparency(n)`, `clear_drawing()`
- 글상자: `write_text(값)`, `append_text(값)`, `prepend_text(값)`, `clear_text()`, `contents_of_textbox("self")`
- 소리: `play_sound("소리이름")`, `play_sound_and_wait("소리")`, `play_sound_for_sec("소리", 초)`, `set_sound_volume(n)`, `stop_sound()`(모든 소리 멈추기. `stop_sound("thisOnly")` = 이 오브젝트 소리만), `stop_bgm()`(배경음 멈추기)
- 판단: `is_key_pressed("space")`, `is_mouse_clicked()`, `is_touched("mouse_pointer"|"edge"|"edge_up"|"edge_down"|"edge_left"|"edge_right"|"오브젝트")`, 비교 `== != > < >= <=`, `and or not`
- 계산: `random.randint(a, b)`(정수. 소수가 필요하면 `random.randint(-100, 100) / 100`), `+ - * / %`, `//`, `Entry.value_of_mouse_pointer("x"|"y")`, `Entry.value_of_object("self"|"오브젝트", "x"|"y"|"size"|"rotation"|"direction"|"shape_number"|"shape_name")`, `Entry.value_of_distance_to("오브젝트"|"mouse_pointer")`, `Entry.value_of_timer()`, `Entry.timer("start"|"stop"|"reset")`, `Entry.timer_view("show"|"hide")`, `Entry.value_of_current_time("year"|"month"|"day"|"hour"|"minute"|"second")`
- 수학: `math.sin/cos/tan/asin/acos/atan(x)`(**도(degree) 단위**), `math.sqrt`, `math.fabs`(절댓값), `math.floor`, `math.ceil`, `math.round`, `math.log10`, `math.log`, `x ** 2`(제곱). **exp·임의 거듭제곱은 없다** → 예: 시그모이드 대신 softsign `x / (1 + math.fabs(x))`.
- 문자: `len(문자열)`, `"점수: " + 점수`(숫자와 합치기 가능), `s[i]`, `s[a:b]`, `s.find(x)`(**1부터 센 위치, 없으면 0**), `s.replace(a, b)`, `s.upper()`
- 자료: `변수 = 값`, `변수 += 값`, `Entry.input("질문")` + `Entry.answer()`, `Entry.answer_view("show"|"hide")`, `Entry.show_variable("변수명")`, `Entry.hide_variable("변수명")`, 리스트 `목록.append(x)`, `목록.pop(i)`, `목록.insert(i, x)`, `목록[i] = x`, `목록[i]`, `len(목록)`, `x in 목록`, `Entry.show_list("목록명")`
- 장면/신호: `Entry.send_signal("신호")`, `Entry.send_signal_wait("신호")`, `Entry.start_scene("장면")`, `Entry.start_scene_of("next"|"prev")`

### 엔트리파이썬 주의점
- **리스트/문자 인덱스는 0부터** (`목록[0]`이 첫 항목 → 블록의 1번째 항목으로 변환됨).
- 파이썬 이름 ≠ 블록 값인 것들: 마우스 = `"mouse_pointer"`, 벽 = `"edge"`, `stop_code("self")` = 자신의 코드, 모양 번호/이름 = `"shape_number"`/`"shape_name"`. 블록 값으로 잘못 쓰면 MCP가 자동 보정하고 warnings에 알려준다.
- 한 이벤트 함수는 하나의 블록 묶음(스레드). 같은 이벤트를 여러 개 정의해도 된다. 같은 오브젝트의 이벤트들은 전역 변수를 함께 쓴다.
- 지원 안 되는 것: `continue`(블록 `continue_repeat`은 blocks로만), 값 반환 함수(`return`), 함수 지역변수, 채우기 블록(§6) → 이런 건 `entry_define_function`(블록)이나 blocks로 만든다. 파이썬에서 `def 함수(인자):`는 일반 함수만.
- **리스트 리터럴(`[1, 2]`, `[]`) 불가** → `entry_data {kind:"list", action:"add", items:[...]}`로 먼저 만들고 코드에선 `목록[i]`, `목록.append(x)`, `목록[i] = x`. (MCP가 감지해서 오류로 알려줌)
- 코드에서 대입(`이름 = 값`)하는 변수는 MCP가 미리 **숨김 전역 변수**로 만들어 둔다(함수 안에서 먼저 읽어도 OK). 무대에 보이게 하려면 `entry_data {action:"set", visible:true}`.
- 다른 오브젝트가 대입하는 변수를 읽기만 하는 스크립트는, 그 변수가 이미 있어야 한다 → 대입하는 오브젝트의 스크립트를 먼저 설정하거나 `entry_data`로 먼저 만든다. (없으면 엔트리가 변수를 문자열로 바꿔버리므로 MCP가 오류로 막음)
- 재귀 함수(자기 자신 호출)·뒤에 정의된 함수 호출 OK (MCP가 함수를 먼저 만들어 둠). 블록으로 만든 함수(`entry_define_function`)도 파이썬에서 이름으로 호출할 수 있다(먼저 정의해 둘 것).
- **오브젝트 전용 변수(복제본마다 따로 갖는 값)는 `self.이름`** 으로 쓴다. 먼저 `entry_data {kind:"variable", action:"add", name, scope:"오브젝트이름"}`로 만들고, 코드에서는 반드시 `self.이름`. 그냥 `이름`으로 쓰면 모든 복제본이 공유하는 전역 변수가 새로 생긴다.
  예: 원본이 `self.번호 = k` 후 `Entry.make_clone_of("self")` → 복제본은 그 값을 복사해 가짐 → `def when_make_clone():` 안에서 `self.번호`로 자기 번호 사용. 자기 위치는 `Entry.value_of_object("self", "x")`.
- 변환이 실패하면 아무것도 바뀌지 않고(새로 만든 변수/함수도 되돌림), 오류 메시지에 **사용자 코드 기준 줄 번호**와 해당 줄이 나온다. 없는 명령(`Entry.say` 등)이면 비슷한 명령을, 정의 안 한 함수를 부르면 그 사실을 함께 알려 준다.
- 모르는 명령은 `entry_block_reference {query:"키워드"}`로 찾으면 python 문법이 함께 나온다. python 문법이 비어 있는 블록은 파이썬으로 쓸 수 없다.
- 스크립트 때문에 새로 생긴 변수(`self.이름` 포함)는 무대에 보이지 않게 숨기고 결과의 `hiddenNewVariables`로 알려 준다.

#### 파이썬과 다르게 동작하는 것 (MCP가 처리하는 것 / 직접 피해야 하는 것)
| 쓰는 코드 | 엔트리에서 | MCP |
|---|---|---|
| `elif 조건:` | 엔트리 변환기는 지원 안 함 | `else:` + `if`로 자동으로 바꿔 넣음 |
| `if (a - b) >= 3:` 처럼 괄호로 시작해 중간에 닫히는 조건 | 문법 오류 | 조건 전체를 괄호로 감싸 자동 처리 |
| `Entry.stop_sound()` | 엔트리는 배경음 멈추기로 바꿈 | 모든 소리 멈추기로 바로잡음. 배경음만 멈추려면 `Entry.stop_bgm()` |
| `for i in range(n):` 안에서 `i` 사용 | 반복 횟수만 쓰이고 `i`는 값이 없음 | 오류로 막음 → 반복 앞에 `i = 0`, 반복 안 끝에 `i += 1` (`for _ in range(n):`) |
| `s.find(x)` | 1부터 센 위치, 없으면 0 | warnings로 알림 |
| `str(x)` | 지원 안 함 | 오류에 대체 방법 안내 (`"점수: " + x`) |
| `a + b` (둘 다 변수) | 계산 블록. 두 값이 숫자처럼 보이면 숫자로 더함(a="1", b="2" → 3), 아니면 이어 붙임 | — |
| `"" + a + b` | 첫 `+`만 글자 합치기, 다음 `+`는 위와 같은 계산 블록 | warnings로 알림. 이어 붙이려면 `a + "_" + b`처럼 사이에 글자를 넣거나 blocks의 `combine_something` |
| `"sc_" + n` | 따옴표 문자열이 한쪽에 있으면 글자 합치기 | — |

## 5. 블록 JSON(compact)으로 작성
`entry_set_script {object, blocks:[[스레드1 블록들], [스레드2 블록들]]}`. 각 스레드의 첫 블록은 보통 이벤트 블록.

블록 하나: `{"type":"블록타입", "params":[입력값...], "statements":[[내부블록...], [else블록...]]}`
- `params`는 **입력칸만 순서대로** (아이콘 칸 제외). 생략하면 기본값. `{"KEY":값}` 객체 형태도 가능(키는 entry_block_reference의 args.key).
- 숫자/문자 입력칸엔 리터럴(`10`, `"안녕"`), 참/거짓 칸엔 `true/false`, 또는 다른 값 블록 객체를 넣는다.
- 드롭다운은 값(`"PLUS"`, `"speak"`) 또는 한글 표시명. **변수/리스트/신호/오브젝트/모양/소리/장면은 이름**으로 쓰면 id로 자동 변환. 키는 `"space"`, `"a"`, `"left"` 등.
- **블록의 리스트 번호는 1부터** (파이썬과 다름).
- 없는 신호 이름은 자동 생성. 없는 변수·모양은 warnings에 표시.
- 함수 호출: `{"type":"call","function":"함수이름","params":[...]}`.
- `statements` 대신 `"do":[...]`, `"then":[...]`, `"else":[...]`도 가능.

```json
[[
  {"type":"when_run_button_click"},
  {"type":"locate_xy","params":[0,-90]},
  {"type":"repeat_inf","statements":[[
    {"type":"_if","params":[{"type":"is_press_some_key","params":["left"]}],"statements":[[{"type":"move_x","params":[-6]}]]},
    {"type":"if_else","params":[{"type":"reach_something","params":["mouse"]}],
     "then":[{"type":"dialog","params":["닿았다!","speak"]}],
     "else":[{"type":"remove_dialog"}]}
  ]]}
],[
  {"type":"when_message_cast","params":["발사"]},
  {"type":"text_write","params":[{"type":"combine_something","params":["점수: ",{"type":"get_variable","params":["점수"]}]}]}
]]
```

자주 쓰는 블록 타입: `when_run_button_click`, `when_some_key_pressed`, `when_object_click`, `when_message_cast`, `message_cast`, `when_scene_start`, `start_scene`, `wait_second`, `repeat_basic`, `repeat_inf`, `repeat_while_true`, `_if`, `if_else`, `wait_until_true`, `stop_object`, `when_clone_start`, `create_clone`, `delete_clone`, `move_direction`, `move_x`, `move_y`, `locate_xy`, `locate_xy_time`, `locate`, `rotate_relative`, `direction_absolute`, `see_angle_object`, `bounce_wall`, `show`, `hide`, `dialog`, `dialog_time`, `change_to_some_shape`, `change_to_next_shape`, `change_effect_amount`, `set_scale_size`, `change_object_index`, `text_write`, `sound_something_with_block`, `reach_something`, `is_press_some_key`, `boolean_basic_operator`(EQUAL/NOT_EQUAL/GREATER/LESS/GREATER_OR_EQUAL/LESS_OR_EQUAL), `boolean_and_or`(AND/OR), `boolean_not`, `calc_basic`(PLUS/MINUS/MULTI/DIVIDE), `calc_rand`, `calc_operation`, `quotient_and_mod`, `coordinate_object`, `coordinate_mouse`, `combine_something`, `get_variable`, `set_variable`, `change_variable`, `ask_and_wait`, `get_canvas_input_value`, `add_value_to_list`, `value_of_index_from_list`, `length_of_list`, `set_fill_color`, `start_fill`, `stop_fill`.
정확한 인자는 항상 `entry_block_reference {types:[...]}`로 확인.

### 함수 (블록)
`entry_define_function`:
```json
{"name":"점프하기","params":["높이",{"label":"만큼"}],
 "body":[{"type":"move_y","params":[{"type":"param","name":"높이"}]}]}
```
- 값 반환: `"kind":"value","return_value":{...}` / 지역변수: `"local_variables":["i"]` + `{"type":"local_set","name":"i","value":0}`, `{"type":"local_get","name":"i"}`.
- 함수 이름 뒤에 `{label}`을 넣은 함수나 값 반환/지역변수 함수가 있으면 파이썬 모드 전환이 거부된다(엔트리 제약). 작품 자체는 블록 모드에서 정상 동작한다.
- 함수 안의 동작(이동·붓 등)은 **그 함수를 호출한 오브젝트**에 적용된다.
- 같은 이름으로 다시 정의하면 id가 유지되고, 그 함수를 부르던 블록도 그대로 남는다(결과의 `keptCalls`). 본문이 잘못돼 실패하면 원래 함수가 그대로 남는다.

## 6. 그리기 (붓 / 채우기)
- 붓: `set_xy`로 이동 → `start_drawing()` → 이동하면 선이 그려짐 → `stop_drawing()`. 선 끝은 각진 모양이라 굵은 짧은 선 = 사각형.
- 굵은 붓으로 아주 짧은 선(길이 0.5 정도)을 그리면 점이 아니라 **진행 방향에 수직인 짧은 눈금**이 그려진다. 점이 필요하면 작은 원 모양 오브젝트를 `stamp()`한다.
- 붓 색은 문자열 식 가능: `Entry.set_brush_color_to(색목록[i])` ("#RRGGBB"). 미리 만든 색 리스트에서 골라 쓰면 명암/그라데이션 표현이 쉽다.
- **또렷한 픽셀/덧칠 잔상 방지**: 기본 엔트리 화면에서 무대 1 = 화면 4/3 픽셀이다. 칸 크기·위치를 **0.75의 배수**(예: 4.5, 7.5)로 맞추면 경계가 화면 픽셀에 딱 맞아 번짐이 없고, 같은 칸을 배경색으로 덧칠해 지울 때 테두리 잔상이 남지 않는다. (덧칠이 수천 번 쌓이면 가끔 `clear_drawing()` 후 다시 그려 정리)
- 배경·기계 테두리 같은 그래픽은 직접 그린 큰 PNG(예: 960×540)를 `props:{scale:0.5}`로 넣으면 선명하다. 화면 위 반사·주사선 같은 효과는 투명 PNG를 그림 오브젝트보다 앞 레이어에 둔다.

### 소리
- 직접 만든 소리 파일을 `sounds\`에 두고 `entry_object_assets {object, action:"add_sound", files:["삐.mp3"]}`로 추가 → 소리 이름은 파일 이름(확장자 제외).
- **엔트리 웹에 올리면 wav 소리는 안 날 수 있다.** 그래서 `add_sound`/`replace_sound`는 mp3가 아닌 파일을 자동으로 mp3로 바꿔 넣는다(엔트리 앱에 들어 있는 ffmpeg 사용, 원본 그대로 넣으려면 `keep_original:true`). 이미 들어간 wav는 `{action:"convert_sounds"}`(object 생략 = 작품 전체)로 id·이름을 유지한 채 바꾼다. 저장 결과의 `webWarnings`도 확인.
- 같은 소리는 동시에 하나만 재생된다. 앞 재생이 끝나기 전에 다시 틀면 그 재생이 통째로 빠질 수 있다 → 겹쳐 틀 소리는 같은 파일을 두 개(A/B)로 넣어 번갈아 쓰고, 반복 간격은 소리 길이 + 0.2초 정도로 잡는다.
- 재생: `Entry.play_sound("이름")`, 길이 지정 `Entry.play_sound_for_sec("이름", 초)`(기다리지 않음), `Entry.play_sound_and_wait("이름")`.
- 효과음은 짧은 파형을 코드로 만들어 mp3로 바꾸면 된다(예: 사각파 = 옛 게임기 삐 소리).
- `clear_drawing()`은 **그 오브젝트가 그린 것만** 지운다. 갱신 주기가 다른 그림(예: 배경 격자 / 매 프레임 바뀌는 그림)은 오브젝트를 나눠서 그린다. 숨긴 오브젝트도 붓은 그려진다.
- 매 프레임 다시 그릴 때는 `clear_drawing()` 후 **같은 프레임 안에서**(반복문 대신 재귀 함수로, §7) 모두 그리면 깜빡임이 없다.
- **다각형 채우기**: `set_fill_color` / `start_fill` / `stop_fill` 블록은 파이썬 문법이 없다. 꼭짓점 좌표를 리스트/변수에 넣어 두고, 채우기 함수를 `entry_define_function`(블록)으로 만든 뒤 파이썬에서 호출한다:
  ```json
  {"name":"면칠하기","params":[],"body":[
    {"type":"set_fill_color","params":[{"type":"get_variable","params":["칠색"]}]},
    {"type":"locate_xy","params":[{"type":"get_variable","params":["x1"]},{"type":"get_variable","params":["y1"]}]},
    {"type":"start_fill"},
    {"type":"locate_xy","params":[{"type":"get_variable","params":["x2"]},{"type":"get_variable","params":["y2"]}]},
    {"type":"locate_xy","params":[{"type":"get_variable","params":["x3"]},{"type":"get_variable","params":["y3"]}]},
    {"type":"locate_xy","params":[{"type":"get_variable","params":["x1"]},{"type":"get_variable","params":["y1"]}]},
    {"type":"stop_fill"}]}
  ```
  (사용할 변수는 `entry_data`로 먼저 만들 것.) 3D 면 그리기는 먼 것부터 그리면(페인터 알고리즘) 가려짐이 표현된다.

## 7. 성능 (계산이 많은 작품: 3D, 시뮬레이션, 신경망 등)
엔트리 블록은 느리다. 아래는 실제 측정값 기준 요령.
- 반복문(`while`/`for`/반복 블록)은 **한 바퀴에 한 프레임(1/60초)**. 1000번 도는 계산 = 16초 이상.
- **반복문이 없는 함수 호출은 한 프레임 안에 끝난다** → 무거운 반복 계산은 재귀 함수로 작성 (깊이 수백까지 OK).
  예: `def 열그리기(i): ...; if i < 47: 열그리기(i + 1)` / 범위 분할 `def 그리기(a, b): if b - a > 1: 그리기(a, m); 그리기(m, b)`.
- 대략적인 비용: 함수 호출 ~80µs, **변수에 쓰기 ~15~30µs**(변수 개수가 많을수록 느려짐), **리스트 칸에 쓰기 ~3µs**, 사칙연산(`+ - * /`, 엔트리가 정밀 계산 라이브러리로 처리) ~9µs, `math.*`·`** 2` ~1.5µs, 읽기 ~2µs.
- **오브젝트 전용 변수(`self.이름`)는 값 넣기가 전역 변수보다 훨씬 싸다**(「승무원 모집중」 실측 100배 이상). 복제본이 매 프레임 쓰는 임시 값은 `self.` 변수에 둔다.
- 그래서:
  1. **자주 바뀌는 값은 변수 대신 리스트 하나에 모아 저장** (`N[0]`, `N[1]`, ...). 신경망 가중치 등에 효과가 크다.
  2. 반복을 펼쳐 쓰고(코드 생성), 고정값(각도표·색표 등)은 리스트로 미리 계산해 둔다.
  3. 같은 식을 두 번 쓰는 대신 중간값을 리스트에 저장, 제곱은 `x * x` 대신 `x ** 2`.
  4. 화면 그리기는 필요할 때만(값이 바뀔 때, 또는 0.1~0.5초 간격) 다시 그린다.
  5. 계산이 몰리는 작업은 프레임당 양을 조절(예: 프레임당 3회)해서 화면이 끊기지 않게 한다.
- 성능 확인: 작품 안에 FPS나 처리량(예: 초당 반복 수)을 변수로 세어 표시하고 `entry_runtime_state`로 읽는다.
- 참고 수치: DDA 레이캐스팅 48열 ≈ 16~20 FPS, 2-4-4-1 신경망 역전파 학습 ≈ 초당 60에포크(XOR).

## 8. 실행 검증 요령
- `entry_run {action:"start", wait_ms}` → 에러 로그(+ `screenshot:true`면 무대 스크린샷, `state:true`면 변수/오브젝트 상태. 둘 다 기본은 꺼짐). 항상 실제로 돌려보고 확인할 것.
- **시간 대신 조건을 기다린다**: `entry_run {action:"start", until:{variable:"단계", value:3}, timeout_ms:20000}`. 이미 실행 중이면 `action:"wait"`. 조건은 변수(`op`: == != > >= < <= contains), 리스트 길이·포함, 오브젝트 속성(`{object, prop:"x"|"y"|"visible"|"picture"|"saying"|"clones"...}`), `{scene}`, `{engine:"stop"}`, `{answer_waiting:true}`, `{sound_played:"이름"}`. 배열은 모두 만족(`until_any:true`면 하나라도). 결과의 `until.met`·`ms`·`values`를 본다. 엔트리 안에서 약 10ms마다 확인하므로 긴 테스트도 끊기지 않는다(최대 10분).
- `entry_input`: `{"type":"key","key":"right","duration_ms":500}`(누르고 있기), `{"type":"click","x":0,"y":0}`(무대 좌표), `{"type":"text","text":"답"}`(묻고 기다리기 대답), `{"type":"wait","ms":300}`, `{"type":"wait_until","until":{...}}`, `{"type":"signal","name":"신호"}`(신호 직접 보내기), `{"type":"object_click","object":"버튼"}`(좌표와 상관없이 그 오브젝트 클릭).
- `entry_input` 결과의 `received`에 입력마다 실제로 시작된 스크립트(`오브젝트: 이벤트`)가 나온다. 비어 있으면 그 입력을 받는 코드가 없는 것이다(키 이름이 다르거나 실행 중이 아님). 클릭이 앞 레이어의 다른 오브젝트에 갔는지도 여기서 보인다. '키가 눌러져 있는가' 같은 판단 블록은 이벤트가 아니라서 나오지 않는다.
- 엔트리는 편집기의 글 입력칸에 포커스가 있으면 '키를 눌렀을 때'를 무시한다('키가 눌러져 있는가'는 동작). `entry_input`이 시작 전에 포커스를 풀어 준다(`focusReleased`).
- 상태의 `clones`(복제본 수), `saying`(말풍선), `picture`, `visible`, 변수·리스트 값으로 로직 검증. 실행 중에 이름 없이 받은 상태는 실행 시작 때와 **달라진** 변수·리스트만 보여 주고 나머지는 `unchanged`에 개수만 적는다(소수는 넷째 자리까지, 리스트는 앞 30개). 바뀌지 않은 값도 봐야 하면 `entry_runtime_state`에 이름을 지정한다.
- **움직임·깜박임·전환은 프레임 시트로**: 실행 중에 `entry_screenshot {frames:8, interval_ms:100}` → 여러 장을 한 PNG에 모아(칸마다 번호와 ms) `screenshots\`에 저장하고 이미지로 돌려준다. 한 프레임 단위는 `interval_ms:16`.
- **소리가 실제로 났는지**: `entry_runtime_state {sounds:true}`(또는 `entry_run`의 `sounds:true`) → 이번 실행에서 재생한 소리(시작부터 ms, 성공 `ok`), 모든 소리 멈춤(`stopAll`), 로드 안 된 소리(`notLoaded`). 같은 소리를 끝나기 전에 다시 틀면 `ok:false`로 나온다(§8-1).
- 무대 스크린샷은 캡처 직전에 무대를 강제로 다시 그려서 찍으므로, 엔트리 창이 가려져 있거나 최소화돼 있어도 현재 상태가 찍힌다. 그래도 로직은 `entry_runtime_state` 값으로 함께 확인하는 것이 정확하다.
- **엔트리 창이 최소화되거나 가려지면** 브라우저가 엔진을 느리게 돌려서, 실행 시간·측정값이 틀어진다(스크린샷만 맞게 나옴). 실행 결과에 `warning`(FPS가 낮음)이 있으면 창을 앞에 띄워 달라고 하거나, `entry_run {action:"step", frames:30}`으로 프레임을 직접 넘기며 확인한다(실행 중에만. 기다리기 블록도 한 프레임씩 흐른다. 넘긴 뒤에는 일시정지 상태이고, 다시 돌리려면 `action:"resume"`). MCP가 `entry_launch`로 띄우는 오프라인 엔트리에는 이 절전을 끄는 옵션을 준다.
- `entry_run start/restart`는 테스트하는 동안 **소리를 끈다**(결과 `muted:true`, 정지하면 다시 켜짐). 소리 재생 여부는 꺼져 있어도 `sounds:true`로 확인된다. 사용자가 소리를 들어야 하면 `mute:false`.
- 코드 수정/오브젝트 변경 도구는 실행 중이면 자동으로 정지 후 적용한다.
- `entry_run start`는 편집기에서 어느 장면을 보고 있든 **첫 장면부터** 실행한다(실제 작품을 켠 것과 같음). 특정 장면부터 보려면 `scene:"장면 이름"`, 지금 장면 그대로는 `scene:"current"`.
- 정지하면 실행 중 바뀐 변수·리스트 값은 실행 전 값으로 돌아간다(`restoredValues`로 알려 줌). 그래도 작품을 연 뒤 값이 바뀐 채 저장하려 하면 저장 결과의 `valuesChanged`로 알려 주니, 테스트 값이면 `restore_values:true`로 다시 저장한다. `entry_data`로 직접 바꾼 값은 의도한 값으로 본다.
- 긴 결과 대신 필요한 값만: `entry_runtime_state {variables:["점수"], lists:["목록"], objects:["주인공"]}`(하나라도 주면 나머지 종류는 빠짐).
- 움직임·모양 바뀜·값 변화를 **시간에 따라** 확인할 때는 `entry_eval_js`로 반복문을 짜지 말고 `entry_watch {start:true, objects:["공"], props:["x","y","picture"], variables:["점수"], duration_ms:3000}`. 숫자는 min/max/maxStep(한 번에 가장 크게 바뀐 양: 순간이동·떨림), 모양·글자는 나온 값별 횟수와 바뀐 순서(값@ms)로 요약된다.

## 8-1. 엔진 특성 (도구로 못 고침, 알고 피할 것)
세 작품(「여우 시집가는 날」, 「메모리 다이브」, 「승무원 모집중」)을 만들며 반복해서 시간을 쓴 것들이다.

| 특성 | 대응 |
|---|---|
| 실행을 시작한 첫 장면에서는 '장면이 시작되었을 때'(`when_start_scene`)가 불리지 않는다. | 첫 장면 준비 코드는 '시작하기 버튼을 클릭했을 때'(`when_start`)에도 건다. |
| '시작하기 버튼을 클릭했을 때'는 실행을 시작한 장면에서만 일어난다. 같은 장면으로 `start_scene`하면 그 장면이 처음부터 다시 시작된다. | 장면마다 준비 코드는 `when_start_scene`. 재도전은 같은 장면으로 `Entry.start_scene("게임")`. |
| 장면을 바꾸면 소리가 **모두** 멈춘다. | 배경음악을 이어 가려면 재생 위치(초)를 변수로 세어 두고, 다음 장면에서 `Entry.play_sound_from_to("음악", 위치, 끝)`. |
| '처음부터 다시 실행하기'(`Entry.start_again()`)는 정지 후 다시 실행이라, 변수가 실행 시작 때 값으로 돌아간다. | 남겨야 할 값(최고 점수 등)이 있으면 같은 장면 다시 시작(`start_scene`)으로 재도전을 만든다. |
| 반복은 한 바퀴에 한 프레임(1/60초)이 걸리고, 기다리기 시간은 프레임 단위로 올림된다. | 많은 칸을 한 번에 처리할 때는 재귀 함수(§7). 정밀한 타이밍은 프레임 수나 타이머로 센다. |
| '신호 보내고 기다리기'는 그 신호를 받는 **모든** 스크립트가 끝날 때까지 기다린다. | 기다리는 신호를 받는 쪽에 무한 반복이나 긴 대기를 넣지 않는다. |
| '다시 시작하기'가 조건 블록 안에 있어도 그 뒤 블록이 계속 실행될 수 있다. | 다시 시작한 뒤에 실행되면 안 되는 블록은 `stop_code`로 끊는다. |
| 밝기·색깔 효과를 준 오브젝트는 모양을 바꿀 때마다 깜박인다. | 모양이 바뀌는 오브젝트에는 효과를 쓰지 않고, 준비 코드에서 `clear_effect()`. |
| 같은 프레임에 모양을 두 번 바꾸면 앞의 것이 남을 수 있다. | 모양 바꾸기 사이에 한 프레임을 둔다. |
| 같은 소리는 동시에 하나만 재생된다. 끝나기 전에 다시 틀면 그 재생은 실패한다. | 같은 파일을 두 소리(A/B)로 넣어 번갈아 튼다. `entry_runtime_state {sounds:true}`의 `ok:false`로 확인. |
| 복제본은 원본 뒤에 그려진다. | 앞에 보여야 하면 복제본에서 `send_layer_to("front")`. |
| 화면을 덮는 페이드가 대사 상자보다 앞 레이어면, 덮인 동안 나온 대사는 안 보인다. | 덮개·대사 상자 레이어 순서를 정해 두고, 대사는 페이드를 연 뒤에. |
| 1픽셀 선은 그림을 줄일 때 사라진다. | 선은 2픽셀 이상. 크게 줄일 그림은 그 크기에 맞춘 그림을 따로 만든다. |
| 화면을 흔들면 배경 가장자리에 빈 줄이 보인다. | 흔드는 동안 배경을 조금 키웠다가 되돌린다. |
| 글상자는 크기 배율 1.5로 만들어진다. | 만든 뒤 `entry_update_object`로 크기를 맞춘다. |

## 9. 고품질 작품 체크리스트
**새 작품을 만들거나 연출을 다듬을 때는 `entry_guide {topic:"style"}`(사람처럼 만들기 지침)도 읽는다.** 특히 움직임·크기·투명도를 바꾸는 반복문에는 `wait_for_sec`를 넣지 않는다(한 바퀴가 이미 1/60초라서, 넣으면 끊겨 보인다).
- 배경 + 어울리는 캐릭터/소품을 라이브러리에서 고르고 `entry_preview_assets`로 확인. 크기와 위치를 무대 안에 맞게 조정.
- **한 장면에 전부 넣지 말고 장면을 나눌 것.** 시작 화면(제목·조작법) → 게임 장면 → 결과(게임오버/클리어)처럼 화면이 바뀌는 단위마다 `entry_scene add`로 장면을 만든다. 장면마다 `entry_scene select` 후 오브젝트를 넣거나 `entry_add_object`의 `scene` 인자로 지정하고, 장면 전환은 `Entry.start_scene("장면 이름")`(또는 신호)로 한다. 한 장면에 오브젝트·코드를 몰아넣으면 겹쳐 보이고 관리가 어렵다. 변수와 신호는 장면과 상관없이 공유되므로 값은 변수로 넘긴다.
- 비슷한 장면(레벨 여러 개 등)을 만들 때는 `entry_scene {action:"duplicate", scene:"원본장면", name:"새이름"}`으로 오브젝트·코드·모양·소리를 그대로 복제할 수 있다. 엔트리가 이름 겹침을 자동으로 피해 번호를 붙이므로(예: `엔트리봇` → `엔트리봇1`), 결과의 `clonedObjects`(새 id/이름 목록)로 새 오브젝트 이름을 확인한 뒤 `entry_update_object`/`entry_set_script`에 그 이름(또는 id)을 쓴다.
- 점수·시간·생명은 변수(무대 표시 위치 정리) 또는 글상자로 깔끔하게 표시. 계산용 변수는 숨긴다.
- 캐릭터 애니메이션: 모양이 여러 개인 스프라이트에서 반복 + `change_shape_to("next")` + 짧은 대기.
- 효과음/배경음악(`entry_object_assets add_sound`)으로 피드백.
- 복제본으로 적·총알·아이템 다수 생성, 화면 밖으로 나가면 `remove_this_clone()`.
- 좌우로 움직이는 캐릭터는 `rotateMethod:"vertical"`.
- 조작법은 화면에 글상자로 안내.
- 완성 후 `entry_run` + `entry_input`으로 실제 플레이 테스트, 저장.

## 9-1. 생성형 AI 사용 표시 (자동)
- **숨은 표시만으로는 보는 사람이 알 수 없다.** 작품을 저장하면 결과의 `aiNotice`에 나온 대로, 공유할 때 작품 설명 맨 위처럼 잘 보이는 곳에 AI 활용을 밝혀 달라고 사용자에게 알린다(예시 문구도 함께). 사용자가 원하면 메인 화면에 작은 글로 넣어 준다.
- AI 검사기에 걸리지 않으려고 ID, 만든 순서, 이미지 정보 등을 바꾸지 않는다. 사용자가 부탁해도 표시를 지우거나 검사를 피하는 일은 돕지 않고, 밝히는 방법을 안내한다.
- MCP가 만드는 블록·오브젝트·변수 등의 ID에 보이지 않는 패턴이 들어가고, 작품에 숨김 변수 `AI_생성_표시`가 생긴다. 화면에 보이는 표시는 없다.
- 이 변수는 지우지 말 것. 사용자가 작품을 공유할 때 AI 사용 사실을 알리기 위한 것이다. `entry_status`의 `aiWatermark`로 확인.
- 파이썬 모드를 오가도 MCP가 바뀌지 않은 블록의 패턴을 복원한다(사람이 고친 블록은 표시하지 않음).

## 9-2. 엔트리파이썬 모드 주의 (엔트리 버그)
- 사용자 함수를 호출하는 작품(특히 반복문 안 호출)은 엔트리가 파이썬으로 바꿀 때 `def`가 빠지고 인자가 `param1`로 바뀐다. 이 상태로 블록 모드로 돌아오면 그 오브젝트 코드가 지워진다.
- `entry_set_coding_mode {mode:"python"}`은 이런 작품이면 전환을 거부한다. 함수가 있는 작품은 블록 모드를 유지하고, 코드는 `entry_set_script {python}`으로 넣을 것(이 경로는 안전함).

## 10. 기타 도구
- `entry_find_usage {name, kind?}`: 변수·리스트·신호·함수·모양·소리·오브젝트·장면을 쓰는 곳(오브젝트·스레드 번호, 함수 이름). 지우거나 이름을 바꾸거나 교체하기 전에 확인.
- `entry_find_usage {unused:true}`: 작품 전체에서 안 쓰는 변수·리스트, 값을 넣기만 하고 읽지 않는 변수, 보내기만/받기만 하는 신호, 부르지 않는 함수. 출시 전 정리용.
- `entry_set_script`는 바꾸기 전 코드를 `backup\scripts\`에 자동 백업한다(작품·오브젝트마다 최근 20개, 결과의 `backup`). 잘못 덮어썼으면 `{object, restore:"last"}`로 되돌리고, 더 이전 것은 `restore:"list"`로 목록을 보고 파일 이름을 준다.
- `entry_status`: 기본은 장면별 오브젝트 이름과 개수만. 변수·리스트·신호·함수는 `include:["variables","lists"]`처럼 필요한 것만(`"all"` = 전부), `scene`으로 한 장면만.
- `entry_get_project {scripts:"python"|"blocks"}`: 전체 구조 + 코드 / `entry_get_script`: 오브젝트 코드 읽기. 긴 코드는 `thread`(번호 또는 `[시작, 끝]`), `event`(블록 타입 또는 신호 이름), `search`(글자)로 일부만 읽고, 잘리면 결과의 `nextOffset`을 `offset`으로 주어 이어 읽는다(`max_chars` 기본 40000).
- `entry_set_coding_mode`: 엔트리 화면을 블록/파이썬 편집 화면으로 전환(표시만 바뀜)
- `entry_scene`, `entry_object_op`(삭제/복제/선택), `entry_object_assets`(모양/소리 추가·삭제·이름변경·제자리 교체 `replace_picture`/`replace_sound`, wav→mp3 `convert_sounds`, 끊긴 참조 검사 `check_refs`)
- `entry_project save`: 저장 뒤 .ent를 다시 읽어 `verify`(빠진 파일, 끊긴 블록 참조, 장면·오브젝트·모양·소리 수, 리스트, 안 쓰는 파일)를 돌려준다. `verify.ok`가 false면 내용을 확인할 것. 교체를 거듭한 작품은 `prune:true`로 저장하면 안 쓰는 옛 파일을 `backup\`으로 옮긴 뒤 저장해 파일이 작아진다. 저장할 때는 첫 장면을 선택한 상태로 저장한다(`first_scene:false`로 끔).
- `entry_project export_json/import_json`: 원본 project JSON 직접 편집(고급)
- `entry_watch`: 실행 중 값을 일정 시간 지켜보고 요약 (위 8 참고)
- `entry_logs`, `entry_eval_js`: 디버깅용 (전역 `Entry`, `window.__entryMcp` 헬퍼)
- `entry_eval_js`가 `wait_ms`(기본 60초) 안에 안 끝나면 `job_id`를 돌려주고 엔트리 안에서 계속 돈다. 같은 코드를 다시 보내지 말고 `{job_id}`로 결과를 받는다(앞 작업이 도는 동안 새 코드는 거부됨: 같은 값을 두 번 바꾸는 사고 방지).
