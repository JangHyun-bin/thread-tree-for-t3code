import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { effort, model, responseSchema } from "./organize.ts";

const MAX_SECONDS = 210;
export interface Usage {
  seconds: number;
  input: number;
  cached: number;
  output: number;
}

function codexEnv() {
  const home = NodeOS.homedir();
  return {
    HOME: home,
    USER: process.env.USER,
    LOGNAME: process.env.LOGNAME,
    LANG: "en_US.UTF-8",
    PATH: [
      NodePath.join(home, ".local", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
    ].join(":"),
    TMPDIR: NodeOS.tmpdir(),
    CODEX_HOME: NodePath.join(home, ".codex"),
  };
}

export async function classify(text: string, signal: AbortSignal) {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "thread-tree-"));
  const env = codexEnv();
  const exe = NodePath.join(env.HOME, ".local", "bin", "codex");
  try {
    const auth = await NodeUtil.promisify(NodeChildProcess.execFile)(exe, ["login", "status"], {
      cwd,
      env,
      timeout: 12000,
      signal,
    }).catch((cause: NodeJS.ErrnoException) => {
      throw Error(cause.code === "ENOENT" ? "CODEX_MISSING" : "CHATGPT_REQUIRED", { cause });
    });
    if (!/Logged in (?:using|with) ChatGPT/i.test(auth.stdout + auth.stderr))
      throw Error("CHATGPT_REQUIRED");
    const config = [
      'model_provider="openai"',
      'forced_login_method="chatgpt"',
      `model_reasoning_effort="${effort}"`,
      'web_search="disabled"',
      "project_doc_max_bytes=0",
      "features.plugins=false",
      "features.apps=false",
      "features.hooks=false",
      "features.shell_tool=false",
      "features.unified_exec=false",
      "features.view_image=false",
      "features.multi_agent=false",
      "features.memories=false",
      "features.shell_snapshot=false",
      "features.tool_suggest=false",
    ];
    await NodeFSP.writeFile(NodePath.join(cwd, "output.json"), JSON.stringify(responseSchema), {
      mode: 0o600,
    });
    const args = [
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "--model",
      model,
      "--thread-source",
      "thread_tree_organize",
      ...config.flatMap((c) => ["-c", c]),
      "--output-schema",
      NodePath.join(cwd, "output.json"),
      "-",
    ];
    const started = Date.now();
    return await new Promise<{ result: unknown; usage: Usage }>((resolve, reject) => {
      const proc = NodeChildProcess.spawn(exe, args, {
        cwd,
        env,
        signal,
        timeout: MAX_SECONDS * 1000,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stream = "",
        failure = "",
        answer = "";
      let usage: Usage | undefined;
      let illegal = false;
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (s: string) => {
        if (failure.length < 4800) failure += s;
      });
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (s: string) => {
        stream += s;
        if (stream.length > 1_000_000) {
          illegal = true;
          proc.kill();
          return;
        }
        const lines = stream.split("\n");
        stream = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line);
            if (event.type === "turn.completed" && event.usage) {
              usage = {
                seconds: (Date.now() - started) / 1000,
                input: event.usage.input_tokens,
                cached: event.usage.cached_input_tokens ?? 0,
                output: event.usage.output_tokens,
              };
            } else if (event.type === "item.completed" && event.item?.type === "agent_message") {
              answer = event.item.text;
            } else if (event.type === "error" || event.type === "turn.failed") {
              failure += String(event.message ?? event.error?.message ?? "").slice(0, 250);
            } else if (event.item && !["agent_message", "reasoning"].includes(event.item.type)) {
              illegal = true;
              proc.kill();
            }
          } catch {
            illegal = true;
            proc.kill();
          }
        }
      });
      proc.once("error", reject);
      proc.stdin.on("error", () => {});
      proc.once("close", (code) => {
        if (signal.aborted) {
          reject(Error("CANCELLED"));
          return;
        }
        if (illegal) {
          reject(Error("INVALID_OUTPUT"));
          return;
        }
        if (code !== 0 || !usage || !answer) {
          const message = /usage limit|quota|rate limit/i.test(failure)
            ? "USAGE_LIMIT"
            : /log in|login|unauthorized|401/i.test(failure)
              ? "CHATGPT_REQUIRED"
              : /model.*(?:unavailable|not supported|not found)/i.test(failure)
                ? "MODEL_UNAVAILABLE"
                : Date.now() - started >= MAX_SECONDS * 1000
                  ? "TIMEOUT"
                  : "INFERENCE_FAILED";
          reject(Error(message));
          return;
        }
        if (
          !Object.values(usage).every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)
        ) {
          reject(Error("INVALID_OUTPUT"));
          return;
        }
        try {
          resolve({ result: JSON.parse(answer), usage });
        } catch {
          reject(Error("INVALID_OUTPUT"));
        }
      });
      proc.stdin.end(text);
    });
  } finally {
    await NodeFSP.rm(cwd, { force: true, recursive: true });
  }
}
