import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

export type Placement = { project: string; task: string };
export type Assignments = Record<string, Placement>;
export type Thread = {
  key: string;
  source: string;
  title: string;
  parent: string | null;
  pinned: boolean;
  status: string;
  updatedAt: string;
  latestId: string | null;
  first: string;
  requests: string[];
  answer: string;
  revision: string;
};
export type Snapshot = {
  environment: string;
  projects: Record<string, string>;
  rows: Thread[];
};

export const liveDirectory = () => NodePath.join(NodeOS.homedir(), ".t3", "userdata");

const excludedTopic =
  /비밀\s*번호|암호|password|passphrase|secret[\s_-]*key|access[\s_-]*token|api[\s_-]*key|private[\s_-]*key|credential|복구\s*구문|인증\s*(코드|번호)/i;
const excludedLine =
  /(?:gh[pousr]_|github_pat_|hf_|sk-|xox[baprs]-|AKIA|AIza|eyJ[\w-]+\.)[\w.-]{5,}|-----\s*(?:BEGIN|END) |(?:auth(?:orization)?|token|cookie|secret|bearer|passwd|pwd|(?:api|private|secret|access|client)[ _-]?(?:key|token|secret)|password|passphrase|pin[ _-]?code|비밀번호)\s*(?:[=:]|\s+\S{5})|\[Attached (?:file|image)|^\s*(?:\$ |sudo |ssh |curl |export |#!|[{}<>]|\|)/i;

export function excerpt(value: string, limit: number): string {
  return Array.from(
    value
      .replace(/-----BEGIN [^\n]*-----[\s\S]*?(?:-----END [^\n]*-----|$)/gi, " ")
      .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/g, " ")
      .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, "$1")
      .split(/\r?\n/)
      .filter((line) => !excludedLine.test(line) && !excludedTopic.test(line))
      .join(" ")
      .replace(/(?:[\w+.-]+:\/\/|www\.|(?:^|\s)(?:~?\/|[A-Za-z]:\\))[^\s]+/gi, " ")
      .replace(/[\w.+-]+@[\w.-]+|\+?\d[\d .()-]{7,}\d|[A-Za-z0-9_./+=-]{24,}/g, " ")
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, limit)
    .join("");
}

export function revision(values: unknown) {
  return NodeCrypto.createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

type Row = {
  id: string;
  project: string;
  title: string;
  parent: string | null;
  pinned: number;
  status: string;
  updated: string;
  lastId: string | null;
};
type Message = { id: string; body: string };
const active = `
SELECT t.thread_id AS id, t.project_id AS project, t.title,
  json_extract(t.payload_json,'$.lineage.parentThreadId') AS parent,
  json_extract(t.payload_json,'$.pinnedAt') IS NOT NULL AS pinned,
  t.updated_at AS updated,
  (SELECT m.message_id FROM orchestration_v2_projection_messages m WHERE m.thread_id=t.thread_id
    AND m.streaming=0 ORDER BY m.created_at DESC,m.message_id DESC LIMIT 1) AS lastId,
  CASE WHEN EXISTS(SELECT 1 FROM orchestration_v2_projection_runtime_requests q
    WHERE q.thread_id=t.thread_id AND q.status='pending' AND q.kind!='user_input') THEN 'approval'
  WHEN EXISTS(SELECT 1 FROM orchestration_v2_projection_runtime_requests q
    WHERE q.thread_id=t.thread_id AND q.status='pending') THEN 'input'
  ELSE (SELECT r.status FROM orchestration_v2_projection_runs r WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1) END AS status
FROM orchestration_v2_projection_threads t
JOIN projection_projects p ON p.project_id=t.project_id
WHERE t.archived_at IS NULL AND t.deleted_at IS NULL AND p.archived_at IS NULL AND p.deleted_at IS NULL
AND coalesce(json_extract(t.payload_json,'$.lineage.relationshipToParent'),'') NOT IN ('subagent','delegation')
AND (json_extract(t.payload_json,'$.pinnedAt') IS NOT NULL OR (
  json_extract(t.payload_json,'$.settledAt') IS NULL AND
  (json_extract(t.payload_json,'$.snoozedUntil') IS NULL OR datetime(json_extract(t.payload_json,'$.snoozedUntil'))<=datetime('now'))))
ORDER BY t.created_at,t.thread_id`;

export function readSnapshot(directory = liveDirectory(), previous?: Snapshot): Snapshot {
  const environment = NodeFS.readFileSync(
    NodePath.join(directory, "environment-id"),
    "utf8",
  ).trim();
  if (!environment || environment.includes(":")) throw Error("Invalid environment");
  const db = new NodeSqlite.DatabaseSync(NodePath.join(directory, "statev2.sqlite"), {
    readOnly: true,
  });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1500; BEGIN");
    const projects: Record<string, string> = {};
    for (const p of db
      .prepare(
        "SELECT project_id,title FROM projection_projects WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY project_id",
      )
      .all()) {
      projects[environment + ":" + p.project_id] = String(p.title);
    }
    const message = (role: "assistant" | "user", order: "ASC" | "DESC", n: number) =>
      db.prepare(`SELECT message_id AS id,substr(json_extract(m.payload_json,'$.text'),1,2048) AS body
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.role='${role}' AND m.streaming=0
      ${role === "user" ? "AND json_extract(m.payload_json,'$.createdBy')='user'" : "AND EXISTS(SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.run_id=m.run_id AND r.status='completed')"}
      ORDER BY m.created_at ${order},message_id ${order} LIMIT ${n}`);
    const firstUser = message("user", "ASC", 1),
      recent = message("user", "DESC", 4),
      last = message("assistant", "DESC", 1);
    const cache = new Map(previous?.rows.map((t) => [t.key, t]));
    const rows = (db.prepare(active).all() as Row[]).map((row) => {
      const key = environment + ":" + row.id;
      const source = environment + ":" + row.project;
      const parent = row.parent ? environment + ":" + row.parent : null;
      const cached = cache.get(key);
      if (
        cached &&
        cached.latestId === row.lastId &&
        cached.updatedAt === row.updated &&
        cached.title === row.title &&
        cached.status === row.status &&
        cached.source === source &&
        cached.parent === parent
      )
        return { ...cached, pinned: !!row.pinned };
      const recentMessages = recent.all(row.id) as Message[];
      const initial = firstUser.get(row.id) as Message | undefined;
      const answer = last.get(row.id) as Message | undefined;
      const sensitive = excludedTopic.test(row.title);
      const safe = (v: Message | undefined, n: number) =>
        sensitive || !v?.body || excludedTopic.test(v.body) ? "" : excerpt(v.body, n);
      const first = safe(initial, 140);
      const requests = recentMessages
        .reverse()
        .filter((m) => m.id !== initial?.id)
        .map((m) => safe(m, 170))
        .filter(Boolean);
      const completed = safe(answer, 190);
      return {
        key,
        source,
        parent,
        title: row.title,
        pinned: !!row.pinned,
        status: row.status || "idle",
        updatedAt: row.updated,
        latestId: row.lastId,
        first,
        requests,
        answer: completed,
        revision: revision([
          row.title,
          source,
          parent,
          first,
          requests,
          completed,
          recentMessages.map((m) => m.id),
          answer?.id,
        ]),
      };
    });
    return { environment, projects, rows };
  } finally {
    db.close();
  }
}

export type ChatLine = { role: "user" | "assistant"; body: string; created: string };
export function conversation(snapshot: Snapshot, key: string, directory = liveDirectory()) {
  if (!snapshot.rows.some((t) => t.key === key)) throw Error("STALE");
  const id = key.slice(snapshot.environment.length + 1);
  const db = new NodeSqlite.DatabaseSync(NodePath.join(directory, "statev2.sqlite"), {
    readOnly: true,
  });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1500");
    const rows = db
      .prepare(`SELECT m.role, m.created_at AS created,
      substr(json_extract(m.payload_json,'$.text'),1,6001) AS body
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.streaming=0 AND (
        (m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user') OR
        (m.role='assistant' AND EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
           WHERE r.run_id=m.run_id AND r.status='completed')))
      ORDER BY m.created_at DESC,m.message_id DESC LIMIT 30`)
      .all(id) as ChatLine[];
    return rows
      .reverse()
      .filter((r) => r.body)
      .map((r) => ({
        ...r,
        body:
          r.body
            .replace(/```[\s\S]*?(?:```|$)/g, "[code]")
            .split(/\r?\n/)
            .map((line) => (excludedLine.test(line) || excludedTopic.test(line) ? "[생략]" : line))
            .join("\n")
            .slice(0, 6000) + (r.body.length > 6000 ? " …" : ""),
      }));
  } finally {
    db.close();
  }
}

export function betaLink(snapshot: Snapshot, key: string) {
  if (!snapshot.rows.some((row) => row.key === key)) throw Error("STALE");
  const id = key.slice(snapshot.environment.length + 1);
  return (
    "t3code://threads/" + encodeURIComponent(snapshot.environment) + "/" + encodeURIComponent(id)
  );
}
