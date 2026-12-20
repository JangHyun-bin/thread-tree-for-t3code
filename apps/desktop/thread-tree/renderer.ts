import type { Bridge, View, DisplayRow, Result } from "./service.ts";
import type { Change } from "./layout.ts";
import type { PickRow, Scope } from "./organize.ts";
import type { Placement } from "./snapshot.ts";

declare global {
  interface Window {
    tree: Bridge;
  }
}
const api = window.tree;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const sidebar = byId("sidebar"),
  content = byId("content"),
  crumb = byId("crumb");
const modal = byId<HTMLDialogElement>("modal");
const search = byId<HTMLInputElement>("search");
const organize = byId<HTMLButtonElement>("organize"),
  undo = byId<HTMLButtonElement>("undo");
const reload = byId<HTMLButtonElement>("reload");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = "", text = "") {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (text) node.textContent = text;
  return node;
}
function icon(name: string) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  return svg;
}
function button(text: string, css: string, run: () => void, symbol?: string, title?: string) {
  const b = el("button", css, text);
  b.type = "button";
  if (symbol) b.prepend(icon(symbol));
  if (title) {
    b.title = title;
    b.setAttribute("aria-label", title);
  }
  b.onclick = run;
  return b;
}
function group<T>(values: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of values) {
    const id = key(item);
    const members = groups.get(id);
    if (members) members.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}
const errors: Record<string, string> = {
  READ_FAILED:
    "Beta의 대화를 읽을 수 없음. 이 Mac에서 T3 Code (Beta)를 확인한 뒤 다시 시도해 주세요.",
  CODEX_MISSING: "이 Mac의 ~/.local/bin/codex를 찾지 못함.",
  CHATGPT_REQUIRED:
    "Codex에서 ChatGPT 계정으로 로그인한 뒤 다시 시도해 주세요. API key는 사용하지 않음.",
  MODEL_UNAVAILABLE: "이 계정에서 gpt-6.3-astra를 사용할 수 없음. 다른 model로 전환하지 않음.",
  INFERENCE_FAILED: "Codex가 응답을 완료하지 못함. 연결과 로그인 상태를 확인해 주세요.",
  INVALID_OUTPUT: "분류 결과를 검증하지 못해 이전 제안을 유지함.",
  INVALID_EDIT: "업무명이나 선택한 항목을 확인해 주세요.",
  INVALID_LAYOUT: "이 Mac의 분류 기록을 읽을 수 없어 저장을 중단함.",
  EXTERNAL_CHANGE: "다른 곳에서 분류 기록이 바뀜. App을 다시 열어 주세요.",
  ENVIRONMENT_CHANGED: "Beta 환경이 바뀌어 기존 분류 적용을 중단함.",
  USAGE_LIMIT: "ChatGPT 사용 한도에 도달함. 기존 배치 유지.",
  CANCELLED: "검토 취소됨. 이전 제안 유지.",
  TIMEOUT: "검토 시간 초과. 이전 제안 유지.",
  OPEN_FAILED: "T3 Code (Beta)에서 열지 못함. 설치 위치를 확인해 주세요.",
  STALE: "대화가 바뀌어 적용을 중단함. 변경분을 다시 검토해 주세요.",
  BUSY: "검토가 끝난 뒤 다시 시도해 주세요.",
};
function errorText(code: string) {
  return errors[code] ?? "요청을 완료하지 못함. 다시 시도해 주세요.";
}
let toastTimer: number | undefined;
function notify(message: string, error = false) {
  const toast = byId("toast");
  toast.hidden = false;
  toast.textContent = message;
  toast.classList.toggle("error", error);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => {
      toast.hidden = true;
    },
    error ? 6800 : 3100,
  );
}

let data: View;
let active: string | undefined;
let filter = "all";
let tab: "proposed" | "review" | "keep" = "proposed";
let mode: "list" | "tree" = "list";
let busy = false,
  loading = false;
let loadVersion = 0,
  chatVersion = 0;
const collapsed = new Set<string>();
const selected = new Set<string>();
let lookup = new Map<string, DisplayRow>();
const task = (placement: Placement) => placement.task || "미분류";
const project = (key: string) => data.projects[key] ?? "No project";
const locationText = (placement: Placement) => project(placement.project) + " / " + task(placement);
const working = (row: DisplayRow) =>
  ["running", "queued", "waiting", "starting", "preparing"].includes(row.status);
const attention = (row: DisplayRow) => row.status === "input" || row.status === "approval";
const byPriority = (a: DisplayRow, b: DisplayRow) =>
  Number(b.pinned) - Number(a.pinned) ||
  Number(attention(b)) - Number(attention(a)) ||
  Number(working(b)) - Number(working(a)) ||
  b.updatedAt.localeCompare(a.updatedAt);
const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
const compareProject = (a: string, b: string) =>
  Number(project(a) === "No project") - Number(project(b) === "No project") ||
  collator.compare(project(a), project(b));
const isMove = (i: PickRow) => i.action === "move" || i.action === "new";
const dateLabel = (value: string) =>
  new Date(value).toLocaleString("ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function status(row: DisplayRow) {
  const name = attention(row)
    ? row.status === "input"
      ? "Input"
      : "Approval"
    : working(row)
      ? "Working"
      : row.status === "completed"
        ? "Done"
        : row.status === "failed"
          ? "Failed"
          : row.status === "interrupted"
            ? "Stopped"
            : "Idle";
  const badge = el("span", "state " + name.toLowerCase());
  badge.title = name;
  badge.setAttribute("aria-label", name);
  if (attention(row)) badge.append(icon("pause"));
  else if (name === "Done") badge.append(icon("check"));
  else badge.append(el("span", "dot"));
  if (attention(row) || working(row)) badge.append(name);
  return badge;
}
function pickThread(key: string) {
  active = key;
  render();
}
function rowButton(row: DisplayRow) {
  const b = button("", "thread", () => pickThread(row.key));
  b.title = row.title;
  b.classList.toggle("active", active === row.key);
  b.classList.toggle("attention", attention(row));
  if (row.parent) {
    const fork = icon("tree");
    fork.classList.add("fork");
    b.append(fork);
  }
  b.append(el("span", "thread-name", row.title || "제목 없음"));
  if (row.locked) b.append(icon("lock"));
  if (row.pinned) b.append(icon("pin"));
  b.append(status(row));
  return b;
}

function renderSidebar() {
  const y = sidebar.scrollTop;
  const filters = byId("filters");
  filters.replaceChildren();
  const q = search.value.trim().toLocaleLowerCase();
  const options: [string, string, (r: DisplayRow) => boolean][] = [
    ["all", "전체", () => true],
    ["pin", "Pin", (r) => r.pinned],
    ["work", "Working", working],
    ["attention", "대기", attention],
  ];
  let visible: DisplayRow[] = [];
  for (const [id, name, match] of options) {
    const rows = data.threads.filter(match);
    if (id === filter) visible = rows;
    const b = button(name, filter === id ? "filter chosen" : "filter", () => {
      filter = id;
      renderSidebar();
      sidebar.scrollTop = 0;
    });
    b.append(el("span", "count", String(rows.length)));
    b.setAttribute("aria-pressed", String(filter === id));
    filters.append(b);
  }
  const filtered = visible.filter((r) =>
    [r.title, locationText(r.current), project(r.source)].join(" ").toLocaleLowerCase().includes(q),
  );
  const projects = group(filtered.sort(byPriority), (t) => t.current.project);
  sidebar.replaceChildren();
  function branch(key: string, label: string, css: string, count: number) {
    const closed = !q && collapsed.has(key);
    const block = el("div", css);
    const b = button(
      "",
      "branch",
      () => {
        if (collapsed.has(key)) collapsed.delete(key);
        else collapsed.add(key);
        renderSidebar();
      },
      "chevron",
    );
    b.setAttribute("aria-expanded", String(!closed));
    b.append(el("span", "branch-name", label), el("span", "count", String(count)));
    const children = el("div", "children");
    children.hidden = !!closed;
    block.append(b, children);
    return { block, children };
  }
  for (const p of [...projects.keys()].sort(compareProject)) {
    const rows = projects.get(p)!;
    const section = branch(p, project(p), "project", rows.length);
    sidebar.append(section.block);
    const tasks = group(rows, (r) => r.current.task);
    for (const [name, members] of tasks) {
      const level = branch(JSON.stringify([p, name]), name || "미분류", "task", members.length);
      section.children.append(level.block);
      for (const row of members) level.children.append(rowButton(row));
    }
  }
  if (!filtered.length)
    sidebar.append(el("div", "empty", q ? "검색 결과 없음" : "표시할 대화 없음"));
  sidebar.scrollTop = y;
}

function showModal(title: string) {
  const top = el("div", "modal-top");
  const head = el("h2", "", title);
  head.id = "dialog-title";
  top.append(
    head,
    button("", "square", () => modal.close(), "close", "닫기"),
  );
  modal.replaceChildren(top);
  modal.oncancel = null;
  modal.showModal();
}
function openEdit(row: DisplayRow) {
  if (busy) return;
  showModal("업무 지정");
  modal.append(el("p", "modal-thread", row.title));
  const suggested = data.staged.find((i) => i.key === row.key && isMove(i));
  const placement = suggested?.after ?? row.current;
  const target = el("select");
  target.id = "target-project";
  for (const id of Object.keys(data.projects).sort(compareProject)) {
    const option = el("option", "", project(id));
    option.value = id;
    option.selected = id === placement.project;
    target.append(option);
  }
  const title = el("input");
  title.value = placement.task;
  title.maxLength = 50;
  title.placeholder = "기존 업무 선택 또는 새 이름 입력";
  title.id = "target-task";
  title.setAttribute("list", "known-tasks");
  const tasks = el("datalist");
  tasks.id = "known-tasks";
  function options() {
    tasks.replaceChildren();
    const placements = [...data.threads.map((t) => t.current), ...data.staged.map((i) => i.after)];
    for (const name of new Set(
      placements.filter((p) => p.project === target.value && p.task).map((p) => p.task),
    )) {
      const option = el("option");
      option.value = name;
      tasks.append(option);
    }
  }
  options();
  target.onchange = () => {
    title.value = "";
    options();
  };
  const label1 = el("label", "field", "표시할 project");
  label1.append(target);
  const label2 = el("label", "field", "업무");
  label2.append(title, tasks);
  const check = el("input");
  check.type = "checkbox";
  check.checked = true;
  const lock = el("label", "lock");
  lock.append(check, "이 위치 고정 · AI 검토에서 제외");
  const footer = el("div", "modal-footer");
  const save = () => {
    modal.close();
    void edit(
      {
        kind: "assign",
        key: row.key,
        target: { project: target.value, task: title.value.trim() },
        lock: check.checked,
      },
      "업무 지정 완료",
    );
  };
  footer.append(
    button("취소", "secondary", () => modal.close()),
    button("저장", "primary", save),
  );
  modal.append(
    label1,
    label2,
    lock,
    el("p", "note", "표시 위치만 바뀜. 업무명을 비우면 해당 project의 미분류로 이동함."),
    footer,
  );
  title.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) save();
  };
  title.focus();
}
async function openBeta(key: string) {
  const res = await api.open(key);
  if (!res.ok) notify(errorText(res.error), true);
}
function renderChat(row: DisplayRow) {
  const request = ++chatVersion;
  const back = button(
    "분류 검토로 돌아가기",
    "link",
    () => {
      active = undefined;
      render();
    },
    "tree",
  );
  crumb.append(back, el("span", "sep", "/"), el("span", "clip", locationText(row.current)));
  const header = el("div", "workspace-heading");
  const title = el("div", "expand");
  title.append(
    el("p", "eyebrow", project(row.source) + "   ·   " + dateLabel(row.updatedAt)),
    el("h1", "chat-title", row.title),
  );
  const controls = el("div", "actions");
  controls.append(button("Beta에서 열기", "primary", () => void openBeta(row.key), "open"));
  header.append(title, controls);
  const toolbar = el("div", "chat-toolbar");
  toolbar.append(
    status(row),
    button(locationText(row.current), "secondary clip", () => openEdit(row), "edit"),
    button(
      row.locked ? "고정 해제" : "위치 고정",
      "secondary",
      () =>
        void edit(
          { kind: "lock", key: row.key, lock: !row.locked },
          row.locked ? "분류 고정 해제" : "AI 검토에서 제외함",
        ),
      "lock",
    ),
  );
  if (row.parent) {
    const parent = lookup.get(row.parent);
    if (parent) {
      const go = button("원본 대화", "secondary", () => pickThread(parent.key), "tree");
      go.title = parent.title;
      toolbar.append(go);
    } else toolbar.append(el("span", "muted", "Fork"));
  }
  const transcript = el("div", "transcript");
  const foot = el(
    "div",
    "chat-foot",
    "최근 대화 30개까지 표시 · 민감한 내용과 code는 일부 생략 · 답변과 작업은 Beta에서 계속",
  );
  content.replaceChildren(header, toolbar, transcript, foot);
  void api.chat(row.key).then((result) => {
    if (request !== chatVersion || active !== row.key) return;
    if (!result.ok) {
      transcript.append(el("p", "empty", errorText(result.error)));
      return;
    }
    if (!result.data.length) transcript.append(el("p", "empty", "표시할 최근 대화가 없음"));
    for (const line of result.data) {
      const message = el("article", "message " + line.role);
      const name = el("h3", "", line.role === "user" ? "나" : "Assistant");
      name.append(el("time", "", dateLabel(line.created)));
      message.append(name, el("div", "body", line.body));
      transcript.append(message);
    }
    transcript.scrollTop = transcript.scrollHeight;
  });
}
function visibleItems() {
  return data.staged.filter((i) => (tab === "proposed" ? isMove(i) : i.action === tab));
}
function syncSelected() {
  const count = selected.size;
  const all = byId<HTMLInputElement>("check-all");
  if (all) {
    all.checked = count > 0 && count === visibleItems().length;
    all.indeterminate = count > 0 && !all.checked;
  }
  document.querySelectorAll<HTMLInputElement>(".pick").forEach((box) => {
    box.checked = selected.has(box.value);
    box.closest(".proposal,.leaf")?.classList.toggle("picked", box.checked);
  });
  const apply = byId<HTMLButtonElement>("apply"),
    keep = byId<HTMLButtonElement>("keep");
  if (apply) {
    apply.disabled = count === 0 || busy;
    apply.textContent = count ? "Apply  " + count : "Apply";
  }
  if (keep) keep.disabled = count === 0 || busy;
  const caption = byId("selection");
  if (caption) caption.textContent = count ? count + "개 선택" : "선택한 항목만 적용됨";
}
function checkbox(item: PickRow) {
  const box = el("input", "pick");
  box.type = "checkbox";
  box.value = item.key;
  box.setAttribute("aria-label", lookup.get(item.key)!.title + " 선택");
  box.onchange = () => {
    if (box.checked) selected.add(item.key);
    else selected.delete(item.key);
    syncSelected();
  };
  return box;
}
function placementText(p: Placement) {
  const label = el("span", "path");
  label.append(
    el("span", "p-name", project(p.project)),
    el("span", "slash", "/"),
    el("span", "t-name", task(p)),
  );
  return label;
}
function listOf(items: PickRow[]) {
  const list = el("div", "review-list");
  for (const item of items) {
    const row = lookup.get(item.key)!;
    const card = el("article", "proposal");
    if (tab !== "keep") card.append(checkbox(item));
    const body = el("div", "expand");
    const heading = el("div", "proposal-title");
    heading.append(button(row.title, "title-link", () => pickThread(row.key)));
    if (item.repeats && item.repeats > 1) {
      const label = item.split
        ? "판단 차이"
        : item.agreement === item.repeats
          ? item.repeats + "회 일치"
          : "업무명 차이";
      heading.append(
        el("span", item.agreement === item.repeats ? "agreement" : "agreement uncertain", label),
      );
    }
    body.append(heading);
    const paths = el("div", "paths");
    paths.append(placementText(item.before));
    if (isMove(item)) paths.append(icon("arrow"), placementText(item.after));
    body.append(paths);
    if (item.reason) body.append(el("p", "reason", item.reason));
    card.append(
      body,
      button("", "square", () => openEdit(row), "edit", "직접 지정 · " + row.title),
    );
    list.append(card);
  }
  return list;
}

function treeCompare(items: PickRow[]) {
  const pair = el("div", "pair");
  for (const side of ["before", "after"] as const) {
    const pane = el("div", "pane");
    const heading = el("div", "pane-label");
    heading.append(
      el("strong", "", side === "before" ? "Before" : "After"),
      el("span", "muted", side === "before" ? "현재 위치" : "제안한 위치"),
    );
    pane.append(heading);
    const byProject = group(items, (i) => i[side].project);
    for (const p of [...byProject.keys()].sort(compareProject)) {
      const section = el("section", "preview-project");
      const title = el("h3");
      title.append(icon("folder"), project(p));
      section.append(title);
      const byTask = group(byProject.get(p)!, (i) => i[side].task);
      for (const [name, members] of byTask) {
        const level = el("div", "preview-level");
        level.append(el("h4", "", name || "미분류"));
        for (const item of members) {
          const row = lookup.get(item.key)!;
          const leaf = el("div", "leaf");
          if (tab !== "keep") leaf.append(checkbox(item));
          const link = button(row.title, "title-link", () => pickThread(row.key));
          link.title = item.reason || row.title;
          leaf.append(link);
          level.append(leaf);
        }
        section.append(level);
      }
      pane.append(section);
    }
    pair.append(pane);
  }
  return pair;
}

function showDetails() {
  showModal("검토 기록");
  modal.append(
    el("p", "modal-thread", data.model + " · " + data.effort + " · ChatGPT subscription"),
  );
  if (data.created) modal.append(el("p", "muted", dateLabel(data.created)));
  const table = el("table");
  const top = el("tr");
  for (const t of ["실행", "시간", "Input", "Cached", "Output"]) top.append(el("th", "", t));
  table.append(top);
  for (const [index, use] of (data.usage ?? []).entries()) {
    const tr = el("tr");
    for (const value of [
      String(index + 1),
      use.seconds.toFixed(1) + " s",
      ...[use.input, use.cached, use.output].map((x) => x.toLocaleString()),
    ])
      tr.append(el("td", "", value));
    table.append(tr);
  }
  modal.append(
    table,
    el(
      "p",
      "note",
      "최근 검토에 사용된 token 수임. 기존 제안의 검토 기록은 다를 수 있음. Input에 Cached가 포함됨.",
    ),
  );
  const footer = el("div", "modal-footer");
  footer.append(button("닫기", "primary", () => modal.close()));
  modal.append(footer);
}

function renderReview(scroll = 0) {
  chatVersion++;
  crumb.append(
    icon("tree"),
    el("strong", "", "Thread Tree"),
    el("span", "sep", "/"),
    el("span", "", "Organize"),
  );
  const heading = el("div", "workspace-heading");
  const name = el("div", "expand");
  const summary = el("div", "summary");
  if (data.created)
    summary.append(button(dateLabel(data.created) + " 검토", "link", showDetails, "info"));
  summary.append(
    el(
      "span",
      "muted",
      data.eligible < data.threads.length
        ? data.threads.length - data.eligible + "개 고정"
        : data.model + " · " + data.effort,
    ),
  );
  name.append(el("h1", "", "분류 검토"), summary);
  const controls = el("div", "actions");
  const run = button(
    data.changed ? "변경분 " + data.changed + "개 검토" : "다시 검토",
    "secondary",
    showRun,
    "organize",
  );
  run.disabled = !data.eligible;
  controls.append(run);
  heading.append(name, controls);
  const tabs = el("div", "tabs");
  const proposals = data.staged.filter(isMove).length;
  const review = data.staged.filter((i) => i.action === "review").length;
  const keep = data.staged.length - proposals - review;
  for (const [id, label, n] of [
    ["proposed", "이동 제안", proposals],
    ["review", "직접 확인", review],
    ["keep", "유지", keep],
  ] as const) {
    const tabButton = button(label, tab === id ? "tab chosen" : "tab", () => {
      if (id !== tab) selected.clear();
      tab = id;
      render();
    });
    tabButton.append(el("span", "count", String(n)));
    tabButton.setAttribute("aria-pressed", String(tab === id));
    tabs.append(tabButton);
  }
  const view = el("div", "segmented");
  for (const [id, label] of [
    ["list", "목록"],
    ["tree", "Tree 비교"],
  ] as const) {
    const b = button(
      label,
      mode === id ? "chosen" : "",
      () => {
        mode = id;
        render();
      },
      id,
    );
    b.setAttribute("aria-pressed", String(mode === id));
    view.append(b);
  }
  tabs.append(view);
  const items = visibleItems();
  const list = el("div", "scroll");
  if (data.stale) {
    const note = el("div", "notice");
    note.append(
      icon("info"),
      "검토 뒤 내용이 달라진 " + data.stale + "개는 제안에서 제외함.",
      button("변경분 검토", "link", showRun),
    );
    list.append(note);
  }
  if (items.length) {
    list.append(mode === "list" ? listOf(items) : treeCompare(items));
  } else {
    const empty = el("div", "empty");
    const first = !data.created;
    empty.append(
      icon(first ? "organize" : "check"),
      el(
        "h2",
        "",
        first
          ? "대화 분류 시작"
          : tab === "proposed"
            ? "남은 이동 제안 없음"
            : tab === "review"
              ? "직접 확인할 대화 없음"
              : "유지할 대화 없음",
      ),
    );
    if (tab === "proposed" && review)
      empty.append(
        button("직접 확인 " + review + "개 보기", "secondary", () => {
          tab = "review";
          render();
        }),
      );
    if (data.changed)
      empty.append(button("검토할 대화 " + data.changed + "개", "primary", showRun, "organize"));
    else if (!data.eligible) empty.append(el("p", "", "검토 가능한 대화가 없음"));
    else empty.append(el("p", "", "대화가 추가되거나 내용이 바뀌면 변경분을 검토할 수 있음."));
    list.append(empty);
  }
  const footer = el("div", "review-footer");
  if (tab !== "keep" && items.length) {
    const all = el("label", "check-all");
    const check = el("input");
    check.type = "checkbox";
    check.id = "check-all";
    check.onchange = () => {
      selected.clear();
      if (check.checked) for (const item of items) selected.add(item.key);
      syncSelected();
    };
    all.append(check, "모두 선택");
    const caption = el("span", "muted");
    caption.id = "selection";
    const keepButton = button(
      "현재 위치 유지",
      "secondary",
      () => void edit({ kind: "keep", keys: [...selected] }, selected.size + "개 현재 위치 유지"),
    );
    keepButton.id = "keep";
    footer.append(all, caption, keepButton);
    if (tab === "proposed") {
      const apply = button(
        "Apply",
        "primary",
        () =>
          void edit({ kind: "apply", keys: [...selected] }, selected.size + "개 분류 적용 완료"),
      );
      apply.id = "apply";
      footer.append(apply);
    }
  } else {
    footer.append(el("span", "muted", "실제 project, fork, pin, 실행 상태는 바뀌지 않음."));
    if (data.undo) footer.append(button("Undo", "secondary", undoEdit, "undo"));
  }
  content.replaceChildren(heading, tabs, list, footer);
  list.scrollTop = scroll;
  syncSelected();
}

function render(scroll = 0) {
  if (!data) return;
  undo.disabled = !data.undo || busy;
  undo.title = data.undo ? "직전 변경 " + data.undo + "개 되돌리기" : "되돌릴 변경 없음";
  organize.disabled = busy;
  reload.disabled = busy;
  renderSidebar();
  crumb.replaceChildren();
  const row = active ? lookup.get(active) : undefined;
  if (row) renderChat(row);
  else {
    active = undefined;
    renderReview(scroll);
  }
}
function receive(next: View, reset = false) {
  const previous = data;
  const before = data?.threads.find((t) => t.key === active);
  data = next;
  lookup = new Map(next.threads.map((t) => [t.key, t]));
  const connection = byId("connection");
  connection.className = "ok";
  connection.replaceChildren(
    el("span", "dot"),
    "T3 Code Beta",
    el("span", "sep", "·"),
    data.threads.length + " threads",
  );
  if (reset) selected.clear();
  for (const key of selected) if (!visibleItems().some((i) => i.key === key)) selected.delete(key);
  if (!reset && previous?.stamp === data.stamp) {
    if (
      previous.threads.some(
        (t, i) =>
          t.status !== next.threads[i]?.status ||
          t.pinned !== next.threads[i]?.pinned ||
          t.updatedAt !== next.threads[i]?.updatedAt,
      )
    ) {
      renderSidebar();
      if (active && before?.status !== lookup.get(active)?.status) renderChatFresh();
    }
    return;
  }
  if (
    !reset &&
    active &&
    before &&
    before.revision === lookup.get(active)?.revision &&
    before.status === lookup.get(active)?.status
  ) {
    renderSidebar();
    return;
  }
  if (!previous || reset)
    tab = data.staged.some(isMove)
      ? "proposed"
      : data.staged.some((i) => i.action === "review")
        ? "review"
        : "proposed";
  render(reset ? 0 : (content.querySelector(".scroll")?.scrollTop ?? 0));
}
function renderChatFresh() {
  const scroll = content.querySelector(".transcript");
  if (scroll && scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - 40) return;
  render();
}

function offline(code: string) {
  byId("connection").className = "offline";
  byId("connection").textContent = "Beta 읽기 중단";
  if (data) notify(errorText(code), true);
  else {
    const empty = el("div", "empty");
    empty.append(
      icon("pause"),
      el("h2", "", "대화 불러오기 실패"),
      el("p", "", errorText(code)),
      button("다시 시도", "secondary", () => void load(true), "refresh"),
    );
    content.replaceChildren(empty);
  }
}
async function load(full = false) {
  if (loading || busy || modal.open) return;
  loading = true;
  const v = ++loadVersion;
  reload.classList.add("refreshing");
  try {
    const result = await api.load(full);
    if (v !== loadVersion || busy || modal.open) return;
    if (result.ok) receive(result.data);
    else offline(result.error);
  } catch {
    offline("READ_FAILED");
  } finally {
    loading = false;
    reload.classList.remove("refreshing");
  }
}
function setBusy(value: boolean) {
  busy = value;
  if (busy) loadVersion++;
  organize.disabled = busy;
  undo.disabled = busy || !data?.undo;
  reload.disabled = busy;
}
async function edit(request: Change, message: string) {
  if (!data || busy || modal.open) return;
  setBusy(true);
  let result: Result<View>;
  try {
    result = await api.edit(data.stamp, request);
  } catch {
    notify("분류 기록을 저장하지 못함.", true);
    return;
  } finally {
    setBusy(false);
  }
  if (result.ok) {
    receive(result.data, true);
    notify(message);
  } else {
    notify(errorText(result.error), true);
    void load(true);
  }
}
function undoEdit() {
  void edit({ kind: "undo" }, "직전 분류 변경을 되돌림");
}

function showRun() {
  if (busy || modal.open) return;
  if (!data) {
    void load(true);
    return;
  }
  if (!data.eligible) {
    notify("검토 가능한 대화가 없음");
    return;
  }
  showModal("Organize");
  modal.append(
    el("p", "modal-thread", "ChatGPT subscription · " + data.model + " · " + data.effort),
  );
  let scope: Scope = data.changed ? "changed" : "all";
  const options = el("div", "scope");
  const start = button("검토 시작", "primary", () => void run(scope), "organize");
  for (const [key, label, n] of [
    ["changed", "새 대화와 변경분", data.changed],
    ["all", "전체 다시 검토", data.eligible],
  ] as const) {
    const radio = el("input");
    radio.type = "radio";
    radio.name = "scope";
    radio.value = key;
    radio.checked = key === scope;
    radio.disabled = n === 0;
    radio.onchange = () => {
      if (radio.checked) scope = key;
    };
    const item = el("label", "scope-option");
    item.append(radio, label, el("strong", "", n + "개"));
    options.append(item);
  }
  const privacy = el("div", "privacy");
  privacy.append(
    el(
      "p",
      "",
      "대화 제목, 첫 요청, 최근 요청 최대 4개, 마지막 완료 답변 일부와 업무명을 Codex에 전송함.",
    ),
    el(
      "p",
      "",
      "고정한 대화는 제외함. 검토에는 계정 사용량이 소모됨. Apply 전까지 현재 배치 유지.",
    ),
  );
  const footer = el("div", "modal-footer");
  footer.append(
    button("취소", "secondary", () => modal.close()),
    start,
  );
  modal.append(options, privacy, footer);
  start.focus();
}
async function run(scope: Scope) {
  if (busy) return;
  setBusy(true);
  const begin = Date.now();
  const progress = el("div", "progress");
  const heading = el("h2", "", "분류 검토 중");
  heading.id = "dialog-title";
  const elapsed = el("span", "elapsed", "0 s");
  const cancel = button("검토 중단", "secondary", () => {
    cancel.disabled = true;
    cancel.textContent = "중단 중…";
    void api.cancel();
  });
  progress.append(
    el("div", "spinner"),
    heading,
    el("p", "", data.model + " · " + data.effort),
    elapsed,
    cancel,
  );
  modal.replaceChildren(progress);
  modal.oncancel = (e) => {
    e.preventDefault();
    cancel.click();
  };
  const ticker = window.setInterval(() => {
    elapsed.textContent = Math.floor((Date.now() - begin) / 1000) + " s";
  }, 1000);
  try {
    const result = await api.organize(scope);
    if (result.ok) {
      active = undefined;
      receive(result.data, true);
      notify("검토 완료 · 선택한 제안만 적용 가능");
    } else notify(errorText(result.error), result.error !== "CANCELLED");
  } catch {
    notify(errorText("INFERENCE_FAILED"), true);
  } finally {
    window.clearInterval(ticker);
    modal.oncancel = null;
    modal.close();
    setBusy(false);
    syncSelected();
  }
}
organize.onclick = showRun;
undo.onclick = undoEdit;
reload.onclick = () => void load(true);
search.oninput = () => {
  if (data) {
    renderSidebar();
    sidebar.scrollTop = 0;
  }
};
document.addEventListener("keydown", (event) => {
  if (modal.open || event.isComposing) return;
  if (event.key === "Escape") {
    if (search.value) {
      search.value = "";
      if (data) renderSidebar();
    } else if (active) {
      active = undefined;
      render();
    }
  }
  if (!event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "k") {
    event.preventDefault();
    search.focus();
    search.select();
  }
  if (key === "r") {
    event.preventDefault();
    void load(true);
  }
  if (key === "o" && event.shiftKey) {
    event.preventDefault();
    showRun();
  }
});
window.addEventListener("focus", () => void load());
window.setInterval(() => {
  if (document.hasFocus() && !document.hidden) void load();
}, 15000);
void load(true);
