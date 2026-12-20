import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "./service.ts";
const api: Bridge = {
  load: (full) => ipcRenderer.invoke("tree:load", full),
  edit: (stamp, edit) => ipcRenderer.invoke("tree:edit", stamp, edit),
  chat: (key) => ipcRenderer.invoke("tree:chat", key),
  open: (key) => ipcRenderer.invoke("tree:open", key),
  organize: (scope) => ipcRenderer.invoke("tree:organize", scope),
  cancel: () => ipcRenderer.invoke("tree:cancel"),
};
contextBridge.exposeInMainWorld("tree", api);

if (process.argv.includes("--tree-render-check")) {
  window.addEventListener("DOMContentLoaded", () => {
    const check = () => {
      if (!document.querySelector("#connection.ok")) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        const rows = [...document.querySelectorAll<HTMLElement>(".thread-name")];
        const overflow =
          rows.some((r) => !r.offsetWidth || !r.offsetHeight) ||
          document.body.scrollWidth > window.innerWidth ||
          !document.querySelector("#organize")?.getBoundingClientRect().width;
        ipcRenderer.send(
          "tree:rendered",
          rows.length,
          document.querySelectorAll(".proposal").length,
          document.querySelectorAll(".pick:checked").length,
          overflow,
        );
      });
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
    check();
  });
}
