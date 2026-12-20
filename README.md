# Thread Tree — an unofficial frontend for T3 Code Nightly

Use **Tasks** to group existing conversations by project and task. Use **Forks** to see which conversation each experiment came from. Switch between them beside **Search** without moving files or duplicating conversations.

The source build includes both views. The published **v0.1.0** ZIP includes the fork tree only.

This project is independent of T3 Tools, Inc. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

## Organize conversations from T3 Code Beta on macOS

The [Thread Tree desktop companion](apps/desktop/thread-tree/README.md) reads the local Beta conversation list and keeps a separate task layout. Review suggestions side by side, apply selected moves, undo them, or lock a placement. Analysis runs on demand using your ChatGPT sign-in through Codex. The companion opens the original conversation in Beta and leaves the Beta and Nightly profiles in place.

## Use the task view

1. [Build this branch](#build-from-source) and select the resulting folder in **View → Use Custom Frontend…**. Open **Thread tree** beside **Search** and choose **Tasks**.
2. Use the folder button on a thread to assign a display project and a task. Choose an existing name or type a new one. A fork in the same project can inherit its parent’s task.
3. Fold any project or task. Counts show requests that need attention, work in progress, and completed responses. Use the crosshair to focus on one task. **Pinned threads** and **Needs attention** keep the same hierarchy.
4. Use **Task layout → Export task layout** to save your assignments. The file contains identifiers and task names. Keep it private. Importing it on another client requires access to the same environment for the threads to match.

For a black background with sky blue selection, mint progress, and amber prompts, import [Black Focus](docs/user/black-focus.json) under **Settings → Appearance → Create theme**. [Full sidebar guide](docs/user/thread-sidebar.md#thread-tree)

## Install the published fork tree on desktop

1. Use T3 Code Nightly **0.1.16-nightly.20261211.6042**. This is the host version targeted by Thread Tree v0.1.0. [Official Nightly release](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16-nightly.20261211.6042)
2. Download **thread-tree-v0.1.0-nightly.6042.zip** from [Thread Tree releases](https://github.com/JangHyun-bin/thread-tree-for-t3code/releases/tag/v0.1.0) and extract it.
3. In the desktop app, choose **View → Use Custom Frontend…** and select the extracted **Thread Tree** folder containing `index.html`. Save any unsent draft before switching.
4. The tree opens in the left sidebar. Use the **Thread tree** button beside Search to switch views. Use a parent's arrow to fold or expand its children.

**View → Restore Bundled Frontend** switches back to the desktop app's bundled UI. Nightly and this downloaded UI update separately. Check the supported host version on each release before switching to a newer Nightly. Custom frontends run with the desktop app’s permissions. [Official custom frontend guide](https://t3.codes/docs/custom-frontends)

## What a duplicate inherits

|               | Behavior                                                                                                                                                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation  | The new thread shows the conversation through the last completed response with a saved checkpoint. A response still streaming in the parent stays in the parent. An empty thread or a fresh duplicate becomes eligible after its first completed response with a checkpoint. |
| Model context | T3 uses a native provider session fork when available. Its portable handoff can instead pass conversation text and selected work records within a length budget. The portable handoff does not resend original attachments or resume running tools.                          |
| Working files | Parent and child use the same project, working directory and Git worktree. File edits are visible from both. Messages sent after duplication belong to the thread where they were sent.                                                                                      |

## 한국어 사용법

현재 branch를 build한 뒤 **Thread tree → 작업**를 선택하면 project 아래에 업무와 대화가 표시됨. 대화 오른쪽에서 업무를 지정하고, 업무 옆의 조준점으로 한 업무에 집중할 수 있음. 실제 작업 경로와 fork 관계는 유지됨. **업무 분류**에서 분류 내보내기와 마지막 변경 취소가 가능함.

기존 v0.1.0 ZIP은 fork 보기만 지원함. Nightly에서 ZIP을 풀고 **View → Use Custom Frontend…**로 `index.html`이 있는 **Thread Tree** 폴더를 선택. 왼쪽에서 원본을 우클릭하고 **Thread 복제**를 선택하면 마지막으로 완료된 답변까지 이어받은 새 대화가 열림. A를 두 번 복제하면 B와 C가 A 아래에, B를 복제하면 D가 B 아래에 표시됨. 각 대화는 독립적으로 이어지고 작업 폴더는 공유됨.

## Build from source

The distribution uses the web frontend at upstream commit [82d0ef7](https://github.com/pingdotgg/t3code/commit/82d0ef70f0d573d09a022922cf5755ead0723acb). The desktop host and backend come from the official Nightly installation.

With Node.js **26.14.0** and pnpm **12.26.0** installed, run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
cd apps/web
APP_VERSION=0.1.16-nightly.20261211.6042 T3CODE_WEB_SOURCEMAP=0 pnpm exec vp build
```

Select `apps/web/dist` in the desktop app to use a local build. The downloadable ZIP also includes the [upstream MIT license](LICENSE) and the frontend's third-party license manifest.
