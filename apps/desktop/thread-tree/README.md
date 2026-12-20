# Thread Tree for T3 Code Beta

이 Mac에서 실행하는 별도 macOS app. T3 Code Beta의 실제 대화를 읽어 project와 업무별로 표시함. Beta와 Nightly의 설치본, profile, sidebar는 그대로 유지됨.

## 사용법

1. 왼쪽 아래 **Organize**를 누르거나 **⇧⌘O**를 입력함. 처음에는 고정하지 않은 전체 대화가 대상임. 이후에는 새 대화와 내용이 달라진 대화를 우선함.
2. 대상 수와 전송 범위를 확인한 뒤 **검토 시작**을 누름. **전체 다시 검토**는 수동으로 위치를 고정한 대화를 계속 제외함. App을 열거나 목록을 새로 고쳐도 Codex를 호출하지 않음.
3. **목록**에서 이유와 표시 위치를 읽거나 **Tree 비교**에서 해당 항목의 Before / After를 확인함. After에는 제안 전체가 표시됨. 이동할 항목을 직접 선택한 뒤 **Apply**를 누름. **현재 위치 유지**를 선택한 항목은 내용이 바뀌거나 전체를 다시 검토할 때까지 제안에서 빠짐.
4. **직접 확인**은 AI가 위치를 정하지 못한 경우임. 연필을 눌러 직접 지정할 수 있음. **이 위치 고정**을 선택하면 다음 검토에서 제외됨. 대화를 선택하고 **고정 해제**를 눌러 다시 포함할 수 있음. 왼쪽 아래 **Undo**로 최근 10회까지 변경을 되돌릴 수 있음. App을 다시 열어도 유지됨.
5. **⌘K**로 검색하고 **⌘R**로 새로고침함. 대화에서 최근 메시지 최대 30개를 읽거나 **Beta에서 열기**로 원본 작업을 계속할 수 있음. App에 돌아오면 목록을 다시 읽고, 사용하는 동안 15초마다 표시 상태를 확인함. 검토 중 내용이 바뀐 제안은 적용 대상에서 제외됨.

## 범위와 보관

- Beta 0.1.15의 local 환경 기준. `~/.t3/userdata/environment-id`와 `statev2.sqlite`를 읽음. DB는 읽기 전용이며 별도 T3 server를 시작하지 않음. 보관·삭제한 대화, 하위 agent와 위임 작업은 제외함. 그 외 활성 대화와 pin한 대화를 포함함.
- 기존 `~/Library/Application Support/Thread Tree/tasks.json`을 최초 분류로 읽음. 검토 결과와 Undo는 같은 위치의 `Organizer/layout.json`에 별도로 저장함. 이 파일에는 대화 식별자, 업무명, 검토 근거가 있으므로 공유에 주의함. 대화 본문이나 Codex 인증값은 저장하지 않음.
- 실제 project, 작업 경로, fork, pin, 실행 상태는 유지함. **Apply**는 이 app의 표시 위치에만 작용함. T3가 내부 DB 구조를 바꾸면 읽기 호환성 확인이 필요함.
- 검토는 `~/.local/bin/codex`의 ChatGPT 로그인과 `gpt-6.3-astra`, `medium`만 사용함. API key 로그인 시 중단함. 검토 한 번에 최대 45개씩 나눠 요청하고 전체 결과를 검증한 뒤 저장함. 중단하거나 실패할 때 이미 사용한 계정 사용량은 남을 수 있음.
- Project·업무명, 대화 제목, 부모 관계와 첫 요청, 최근 요청 최대 4개, 마지막 완료 답변의 일부를 사용함. 식별자는 임시 기호로 치환함. 첨부물·code block·일반적인 인증값은 제외하지만 모든 민감한 표현을 판별할 수는 없음. 제외가 필요한 대화는 검토 전에 위치를 고정함.
- 최초 비교용으로 여러 번 검토한 항목에만 일치 여부가 표시됨. 평소 검토는 한 번씩 실행함. 위치나 이동 여부가 달랐던 초기 제안은 직접 확인 대상으로 유지함.

## Build와 검증

저장소 root에서 Node.js 26.14와 desktop package에 지정된 Electron을 사용함. 아래 경로는 runtime을 기본 위치에 설치한 경우임. 다른 위치에 같은 version이 있으면 절대 경로로 지정할 수 있음.

```sh
src="$PWD/apps/desktop/thread-tree"
runtime="$PWD/apps/desktop/node_modules/electron/dist/Electron.app"
apps/desktop/node_modules/.bin/tsc -p "$src/tsconfig.test.json"
node --test "$src/test/organize.test.ts"
"$src/build-macos.sh" "$runtime" "$HOME/Applications/Thread Tree.app"
node "$src/test/desktop-smoke.mjs" "$runtime/Contents/MacOS/Electron"
```

Build는 기존 app을 덮어쓰지 않음. 선택 사항으로 세 번째 인자에 .icns 경로 지정 가능. 이 Mac에서 쓰는 ad hoc 서명본이며 외부 배포용 공증은 포함하지 않음. Desktop test에는 격리된 임시 HOME, 시험용 DB와 Codex 대역만 사용함.

설치한 Thread Tree가 종료된 상태에서 아래 명령으로 실제 목록이 그려지는지 확인할 수 있음. 대화나 분류를 바꾸지 않고 행 수, 제안 수, 선택 수와 표시 상태만 출력한 뒤 종료함.

```sh
env -u ELECTRON_RUN_AS_NODE "$HOME/Applications/Thread Tree.app/Contents/MacOS/Thread Tree" --verify-launch
```
