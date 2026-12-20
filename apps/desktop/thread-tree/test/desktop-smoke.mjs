import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { createService } from "../service.ts";
import { fixture, response } from "./fixture.ts";

const requireWeb = NodeModule.createRequire(new URL("../../../web/package.json", import.meta.url));
const { _electron: electron } = requireWeb("playwright");
const main = NodePath.resolve(import.meta.dirname, "../dist/main.mjs");
const executablePath =
  process.argv[2] ||
  NodePath.resolve(
    import.meta.dirname,
    "../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
  );

NodeTest.test(
  "a separate Electron window can review, select, reopen, undo and cancel without touching the source",
  async (t) => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "thread-tree-desktop-"));
    const { source, root } = fixture(home);
    const db = NodePath.join(source, "statev2.sqlite");
    const before = NodeFS.readFileSync(db);
    const service = createService(root, source, async (text) => response(text));
    const review = await service.organize("all");
    const entry = NodePath.join(home, "fixture.mjs");
    NodeFS.writeFileSync(
      entry,
      [
        'import {app} from "electron"; import {homedir} from "node:os";',
        "if(homedir()!==" + JSON.stringify(home) + ')throw Error("Wrong test home");',
        'app.setPath("appData",' + JSON.stringify(NodePath.join(home, "appdata")) + ");",
        "await import(" + JSON.stringify(main) + ");",
      ].join("\n"),
    );
    const bin = NodePath.join(home, ".local", "bin");
    NodeFS.mkdirSync(bin, { recursive: true });
    const stub = NodePath.join(bin, "codex");
    NodeFS.writeFileSync(
      stub,
      '#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexec /bin/sleep 120\n',
      { mode: 0o700 },
    );
    let client;
    t.after(async () => {
      try {
        await client?.close();
      } finally {
        NodeFS.rmSync(home, { force: true, recursive: true });
      }
    });
    async function start() {
      client = await electron.launch({
        executablePath,
        args: [entry],
        timeout: 15000,
        env: { HOME: home, PATH: "/usr/bin:/bin", TMPDIR: home, LANG: "en_US.UTF-8" },
      });
      const page = await client.firstWindow();
      page.setDefaultTimeout(8000);
      await page.locator("#connection.ok").waitFor();
      NodeAssert.equal(await page.locator(".thread").count(), review.threads.length);
      return page;
    }
    let page = await start();
    const count = await page.locator(".proposal").count();
    NodeAssert.equal(await page.locator(".pick:checked").count(), 0);
    await page.getByText("Tree 비교", { exact: true }).click();
    await page.locator(".pane:first-child .pick").first().check();
    NodeAssert.equal(await page.locator(".pane:last-child .pick:checked").count(), 1);
    await page.getByText("목록", { exact: true }).click();
    await page.locator("#apply").click();
    await page.locator("#undo:enabled").waitFor();
    await client.close();
    page = await start();
    NodeAssert.equal(await page.locator(".proposal").count(), count - 1);
    await page.locator("#undo").click();
    await page.locator("#undo:disabled").waitFor();
    NodeAssert.equal(await page.locator(".proposal").count(), count);
    await page.locator("#filters button").last().click();
    NodeAssert.equal(await page.locator(".thread").count(), 2);
    await page.locator(".thread").first().click();
    await page.locator(".message").first().waitFor();
    NodeAssert.equal(await page.locator(".message").count(), 2);
    await page.locator(".chat-toolbar .secondary").first().click();
    await page.locator("#target-task").fill("새 업무");
    await page.locator("#modal").getByText("저장", { exact: true }).click();
    await page.getByText("고정 해제", { exact: true }).waitFor();
    await page.locator("#undo").click();
    await page.getByText("위치 고정", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#organize").click();
    await page.locator("#modal .primary").click();
    await page.locator(".spinner").waitFor();
    await page.locator("#modal .secondary").click();
    await page.locator("#modal").waitFor({ state: "hidden" });
    NodeAssert.match(await page.locator("#toast").innerText(), /취소/);
    NodeFS.writeFileSync(stub, '#!/bin/sh\necho "Logged in using an API key"\n');
    await page.locator("#organize").click();
    await page.locator("#modal .primary").click();
    await page.locator("#modal").waitFor({ state: "hidden" });
    NodeAssert.match(await page.locator("#toast").innerText(), /ChatGPT 계정/);
    await client.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(955, 620),
    );
    await page.locator("#filters button").first().click();
    NodeAssert.equal(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
      true,
    );
    NodeAssert.equal(await page.evaluate(() => typeof window.require), "undefined");
    NodeAssert.deepEqual(NodeFS.readFileSync(db), before);
  },
);
