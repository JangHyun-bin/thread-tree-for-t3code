import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { app, BrowserWindow, ipcMain, Menu, session } from "electron";
import { createService } from "./service.ts";

app.setName("Thread Tree");
const verifyLaunch = app.commandLine.hasSwitch("verify-launch");
const root = NodePath.join(app.getPath("appData"), "Thread Tree");
const profile = NodePath.join(root, "Organizer", "Desktop");
NodeFS.mkdirSync(profile, { recursive: true, mode: 0o700 });
app.setPath("userData", profile);
let service: ReturnType<typeof createService> | undefined;
let window: BrowserWindow | undefined;
const known = new Set([
  "CANCELLED",
  "CODEX_MISSING",
  "TIMEOUT",
  "USAGE_LIMIT",
  "MODEL_UNAVAILABLE",
  "INFERENCE_FAILED",
  "INVALID_OUTPUT",
  "CHATGPT_REQUIRED",
  "INVALID_LAYOUT",
  "INVALID_EDIT",
  "EXTERNAL_CHANGE",
  "NO_UNDO",
  "STALE",
  "ENVIRONMENT_CHANGED",
  "OPEN_FAILED",
  "BUSY",
]);

function register() {
  const get = () => (service ??= createService(root));
  function handle<Args extends unknown[]>(name: string, run: (...args: Args) => unknown) {
    ipcMain.handle("tree:" + name, async (e, ...args: Args) => {
      if (
        !window ||
        window.webContents !== e.sender ||
        e.senderFrame !== window.webContents.mainFrame
      )
        return { ok: false, error: "DENIED" };
      try {
        return { ok: true, data: await run(...args) };
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        return { ok: false, error: known.has(code) ? code : "READ_FAILED" };
      }
    });
  }
  handle("load", (full: boolean) => get().load(full));
  handle("edit", (...args: Parameters<ReturnType<typeof get>["edit"]>) => get().edit(...args));
  handle("organize", (...args: Parameters<ReturnType<typeof get>["organize"]>) =>
    get().organize(...args),
  );
  handle("cancel", () => get().cancel());
  handle("chat", (key: string) => get().chat(key));
  handle("open", async (key: string) => {
    const url = get().link(key);
    try {
      await NodeUtil.promisify(NodeChildProcess.execFile)(
        "/usr/bin/open",
        ["-a", "/Applications/T3 Code (Beta).app", url],
        { timeout: 8500 },
      );
    } catch {
      throw Error("OPEN_FAILED");
    }
  });
}

function show() {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1280,
    height: 830,
    minWidth: 955,
    minHeight: 620,
    title: "Thread Tree",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 17, y: 17 },
    show: false,
    backgroundColor: "#0c0d0f",
    webPreferences: {
      preload: NodePath.join(import.meta.dirname, "preload.cjs"),
      additionalArguments: verifyLaunch ? ["--tree-render-check"] : [],
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  window = win;
  if (verifyLaunch) {
    const timeout = setTimeout(() => {
      process.stderr.write("Thread Tree launch timed out\n");
      app.exit(1);
    }, 15000);
    ipcMain.once(
      "tree:rendered",
      (event, rows: number, proposals: number, selected: number, overflow: boolean) => {
        clearTimeout(timeout);
        const live = service?.load();
        const expected = live?.staged.filter(
          (item) => item.action === "new" || item.action === "move",
        ).length;
        const valid =
          live &&
          event.sender === win.webContents &&
          rows === live.threads.length &&
          (!expected || proposals === expected) &&
          selected === 0 &&
          !overflow;
        process.stdout.write(
          JSON.stringify({ rows, proposals, selected, overflow, valid: !!valid }) + "\n",
        );
        app.exit(valid ? 0 : 1);
      },
    );
  }
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    service?.cancel();
    window = undefined;
  });
  void win.loadFile(NodePath.join(import.meta.dirname, "index.html"));
}
if (!app.requestSingleInstanceLock()) app.exit(verifyLaunch ? 1 : 0);
else {
  app.on("second-instance", () => {
    if (app.isReady()) show();
  });
  app.on("before-quit", () => service?.cancel());
  app.on("window-all-closed", () => app.quit());
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
      (_req, done) => done({ cancel: true }),
    );
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: app.name,
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "Edit",
          submenu: [
            { role: "undo" },
            { role: "redo" },
            { type: "separator" },
            { role: "cut" },
            { role: "copy" },
            { role: "paste" },
            { role: "selectAll" },
          ],
        },
        {
          label: "View",
          submenu: [
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { type: "separator" },
            { role: "togglefullscreen" },
          ],
        },
        { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }] },
      ]),
    );
    register();
    show();
    app.on("activate", show);
  });
}
