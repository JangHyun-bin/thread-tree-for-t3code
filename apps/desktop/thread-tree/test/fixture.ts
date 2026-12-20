import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const sampleTitles = [
  "초대 화면과 회원 가입 흐름",
  "결제 기록 확인",
  "팀별 접근 권한 점검",
  "화면 크기별 탐색 메뉴 개선",
  "문서 검색 결과 정렬",
  "새로운 업무 주제 조사",
  "보관함의 오래된 작업",
  "담당 agent의 작업",
  "다음 주에 다시 확인",
  "종료한 대화",
  "삭제한 대화",
  "프로필에서 사진 변경",
  "테마 대비와 글자 가독성",
  "고객 문의 처리 절차",
  "배포 전 최종 검토",
  "온보딩 문서 작성",
  "검색 결과 요약",
  "홈 화면 탐색",
];

export function fixture(home: string, count = sampleTitles.length) {
  const source = NodePath.join(home, ".t3", "userdata");
  const root = NodePath.join(home, "appdata", "Thread Tree");
  NodeFS.mkdirSync(source, { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(NodePath.join(source, "environment-id"), "env-test\n");
  const db = new NodeSqlite.DatabaseSync(NodePath.join(source, "statev2.sqlite"));
  db.exec(
    "CREATE TABLE projection_projects(project_id TEXT,title TEXT,archived_at TEXT,deleted_at TEXT);" +
      "INSERT INTO projection_projects VALUES ('a','Studio',NULL,NULL),('b','Field',NULL,NULL),('n','No project',NULL,NULL);" +
      "CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,project_id TEXT,title TEXT,payload_json TEXT,created_at TEXT,updated_at TEXT,archived_at TEXT,deleted_at TEXT);" +
      "CREATE TABLE orchestration_v2_projection_runs(thread_id TEXT,run_id TEXT,status TEXT,ordinal INTEGER);" +
      "CREATE TABLE orchestration_v2_projection_messages(thread_id TEXT,run_id TEXT,message_id TEXT,created_at TEXT,role TEXT,streaming INTEGER,payload_json TEXT);" +
      "CREATE TABLE orchestration_v2_projection_runtime_requests(thread_id TEXT,kind TEXT,status TEXT);",
  );
  const assignments: Record<string, { project: string; task: string }> = {};
  for (let i = 1; i <= count; i++) {
    const title = sampleTitles[i - 1] ?? "작업 " + i;
    const id = "mcp:" + i;
    const time = new Date(Date.UTC(2026, 0, 2, 3, 0, i)).toISOString();
    const project = i === 6 ? "n" : i < 6 || i % 2 === 0 ? "a" : "b";
    const payload = {
      pinnedAt: i === 2 || i === 4 || i === 12 ? time : null,
      settledAt: i === 2 || i === 10 ? time : null,
      snoozedUntil: i === 9 ? "2099-01-01T00:00:00Z" : null,
      lineage:
        i === 4 || i === 8
          ? { parentThreadId: "mcp:1", relationshipToParent: i === 8 ? "subagent" : "fork" }
          : undefined,
    };
    db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES(?,?,?,?,?,?,?,?)").run(
      id,
      project,
      title,
      JSON.stringify(payload),
      time,
      time,
      i === 7 ? time : null,
      i === 11 ? time : null,
    );
    db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES(?,?,?,?)").run(
      id,
      "run" + i,
      i === 4 || i === 12 ? "running" : i === 16 ? "failed" : "completed",
      1,
    );
    if (i === 2 || i === 3)
      db.prepare("INSERT INTO orchestration_v2_projection_runtime_requests VALUES(?,?,?)").run(
        id,
        i === 2 ? "user_input" : "command",
        "pending",
      );
    const add = (role: string, body: string, createdBy: string, streaming = 0, offset = 0) => {
      db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,?,?,?,?)").run(
        id,
        "run" + i,
        id + "-" + offset,
        time,
        role,
        streaming,
        JSON.stringify({ createdBy, text: body }),
      );
    };
    add("user", title + " 요청", "user");
    add("assistant", "검토 내용 정리 완료", "agent", 0, 1);
    add("assistant", "unfinished", "agent", 1, 2);
    add("user", "agent request", "agent", 0, 3);
    if (i > 1 && i !== 6)
      assignments["env-test:" + id] = {
        project: "env-test:" + project,
        task: i < 5 ? "사용자 경험" : i % 2 ? "시각화와 검증" : "개발 계획",
      };
  }
  db.close();
  NodeFS.writeFileSync(
    NodePath.join(root, "tasks.json"),
    JSON.stringify({ version: 1, assignments }),
    { mode: 0o600 },
  );
  return { source, root };
}
export const usage = { seconds: 12, input: 450, cached: 0, output: 60 };
export function response(prompt: string) {
  const items = JSON.parse(prompt.slice(prompt.lastIndexOf("\n") + 1));
  return {
    usage,
    result: {
      decisions: items.threads.map(
        (item: { id: string; origin: string; previous: { task: string }; title: string }) => {
          const keep = item.id === "t4" || item.id === "t10" || item.id === "t12";
          return {
            id: item.id,
            action: keep ? "keep" : item.id === "t3" ? "review" : "new",
            project: item.origin,
            task: keep ? item.previous.task : item.id === "t1" ? "사용자 경험" : "업무 " + item.id,
            reason: keep ? "" : item.title + " 관련 검토 항목으로 분류함.",
          };
        },
      ),
    },
  };
}
