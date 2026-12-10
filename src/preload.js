const { contextBridge, ipcRenderer } = require("electron");

const call = (ch) => (arg) => ipcRenderer.invoke(ch, arg);
const on = (ch) => (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld("tiny", {
  info: call("app:info"),
  catalogVersions: call("versions:catalog"),
  openFolder: call("game:folder"),
  gameContent: call("game:content"),
  lastEntry: call("game:last"),
  settings: call("settings:get"),
  saveSettings: call("settings:set"),
  mcAccounts: call("mc:accounts"),
  mcLogin: call("mc:login"),
  mcSelect: call("mc:select"),
  mcLogout: call("mc:logout"),
  launch: call("game:launch"),
  catalog: call("tinymods:catalog"),
  install: call("tinymods:install"),
  removeFile: call("tinymods:remove"),
  openExternal: call("open:external"),
  installUpdate: call("update:install"),
  onLaunch: on("launch"),
  onLog: on("log"),
  onInstall: on("install"),
  onUpdate: on("update"),
});
