// TinyLauncher – main process
const { app, BrowserWindow, ipcMain, shell, safeStorage, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const http = require("http");
const { autoUpdater } = require("electron-updater");
const { Auth } = require("msmc");
const game = require("./game");

const ROOT = path.join(app.getPath("appData"), ".tinylauncher");
const STORE = path.join(ROOT, "launcher.json");
const CATALOG_URL = "https://tinylauncher.web.app/tinymods/catalog.json";
let win;
let running = null;

// ---------- small JSON store ----------
function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE, "utf8")); } catch { return {}; }
}
function writeStore(patch) {
  const s = { ...readStore(), ...patch };
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(s, null, 2));
  return s;
}
const enc = (t) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t).toString("base64") : "plain:" + t);
const dec = (t) => (t.startsWith("plain:") ? t.slice(6) : safeStorage.decryptString(Buffer.from(t, "base64")));
const send = (ch, data) => win && !win.isDestroyed() && win.webContents.send(ch, data);

// ---------- renderer is served from http://localhost so Firebase popups work ----------
function serveRenderer() {
  const dir = path.join(__dirname, "renderer");
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p === "/") p = "/index.html";
      const file = path.normalize(path.join(dir, p));
      if (!file.startsWith(dir)) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
        res.end(buf);
      });
    });
    // fixed port: the page origin must stay the same so the Firebase login is remembered
    let port = 47615;
    srv.on("error", () => srv.listen(++port, "127.0.0.1"));
    srv.on("listening", () => resolve(port));
    srv.listen(port, "127.0.0.1");
  });
}

async function createWindow() {
  const port = await serveRenderer();
  win = new BrowserWindow({
    width: 1180, height: 720, minWidth: 980, minHeight: 620,
    backgroundColor: "#1b1714", title: "TinyLauncher",
    icon: path.join(__dirname, "renderer", "img", "icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: process.platform === "darwin" ? undefined : { color: "#1b1714", symbolColor: "#e9dcc8", height: 38 },
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  // Firebase sign-in popups stay inside the app, every other link opens in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || /firebaseapp\.com\/__\/auth|accounts\.google|login\.(microsoftonline|live)\.com/.test(url))
      return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true } };
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadURL(`http://localhost:${port}/index.html`);
}

// ---------- auto update (GitHub releases) ----------
function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.on("update-available", (i) => send("update", { state: "downloading", version: i.version }));
  autoUpdater.on("download-progress", (p) => send("update", { state: "downloading", percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (i) => send("update", { state: "ready", version: i.version }));
  autoUpdater.on("error", (e) => send("update", { state: "error", message: String(e.message || e) }));
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 30 * 60 * 1000);
}
ipcMain.handle("update:install", () => autoUpdater.quitAndInstall());
ipcMain.handle("app:info", () => ({ version: app.getVersion(), root: ROOT, platform: process.platform }));

// ---------- versions + loaders ----------
ipcMain.handle("versions:catalog", async (_e, force) => { const c = await game.catalog(force); const { urls, ...rest } = c; return rest; });
const gameDir = (entry) => path.join(ROOT, "game", entry.kind === "snapshot" ? "vanilla" : entry.kind + "-" + entry.mc);
ipcMain.handle("game:folder", (_e, entry) => { const d = entry ? gameDir(entry) : ROOT; fs.mkdirSync(d, { recursive: true }); shell.openPath(d); });
ipcMain.handle("game:content", async (_e, entry) => {
  const out = {};
  for (const f of ["mods", "resourcepacks", "shaderpacks", "datapacks"]) { try { out[f] = await fsp.readdir(path.join(gameDir(entry), f)); } catch { out[f] = []; } }
  return out;
});

// ---------- settings ----------
ipcMain.handle("settings:get", () => ({ ram: 4, snapshots: false, closeOnPlay: false, ...(readStore().settings || {}) }));
ipcMain.handle("settings:set", (_e, s) => writeStore({ settings: s }).settings);

// ---------- Minecraft account (Microsoft, must own the game) ----------
function accounts() { return readStore().accounts || []; }
function publicAccounts() { const sel = readStore().selected; return accounts().map((a) => ({ uuid: a.uuid, name: a.name, selected: a.uuid === sel })); }
ipcMain.handle("mc:accounts", () => publicAccounts());
ipcMain.handle("mc:login", async () => {
  const auth = new Auth("select_account");
  const xbox = await auth.launch("electron", { width: 520, height: 680, title: "Connexion Microsoft" });
  const mc = await xbox.getMinecraft(); // throws if the account does not own Minecraft
  if (!mc.profile || !mc.profile.id) throw new Error("Ce compte Microsoft ne possède pas Minecraft: Java Edition.");
  const list = accounts().filter((a) => a.uuid !== mc.profile.id);
  list.push({ uuid: mc.profile.id, name: mc.profile.name, token: enc(xbox.save()) });
  writeStore({ accounts: list, selected: mc.profile.id });
  return publicAccounts();
});
ipcMain.handle("mc:select", (_e, uuid) => { writeStore({ selected: uuid }); return publicAccounts(); });
ipcMain.handle("mc:logout", (_e, uuid) => {
  const s = readStore();
  const list = accounts().filter((a) => a.uuid !== uuid);
  writeStore({ accounts: list, selected: s.selected === uuid ? list[0]?.uuid : s.selected });
  return publicAccounts();
});
async function freshToken() {
  const s = readStore();
  const acc = accounts().find((a) => a.uuid === s.selected);
  if (!acc) throw new Error("Ajoute ton compte Minecraft (Microsoft) dans Réglages pour jouer.");
  const xbox = await new Auth("select_account").refresh(dec(acc.token));
  const mc = await xbox.getMinecraft();
  acc.token = enc(xbox.save());
  writeStore({ accounts: accounts().map((a) => (a.uuid === acc.uuid ? acc : a)) });
  const m = mc.mclc();
  return { name: m.name, uuid: m.uuid, token: m.access_token, xuid: m.meta && m.meta.xuid };
}

// ---------- launch ----------
ipcMain.handle("game:launch", async (_e, entry) => {
  if (running) throw new Error("Minecraft est déjà lancé.");
  const settings = { ram: 4, ...(readStore().settings || {}) };
  send("launch", { step: "Connexion au compte…" });
  const account = await freshToken();
  writeStore({ lastEntry: entry });
  running = true;
  try {
    running = await game.launch({
      root: ROOT, gameDir: gameDir(entry), entry, account, ram: settings.ram,
      onProgress: (p) => send("launch", p),
      onLog: (l) => { send("log", l); if (/Sound engine started|Backend library: LWJGL|Created: d+xd+/.test(l)) send("launch", { step: "running" }); },
      onExit: (code) => { running = null; send("launch", { step: "closed", code }); if (win) win.show(); },
    });
  } catch (e) { running = null; throw e; }
  if (settings.closeOnPlay && win) win.hide();
  return true;
});
ipcMain.handle("game:last", () => readStore().lastEntry || null);

// ---------- TinyMods ----------
ipcMain.handle("tinymods:catalog", async () => {
  const r = await fetch(CATALOG_URL + "?t=" + Date.now());
  if (!r.ok) throw new Error("TinyMods est injoignable.");
  return r.json();
});
const FOLDERS = { mod: "mods", resourcepack: "resourcepacks", datapack: "datapacks", shader: "shaderpacks" };
async function download(url, dest, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Téléchargement impossible (" + r.status + ")");
  const total = +r.headers.get("content-length") || 0;
  const chunks = []; let got = 0;
  for await (const c of r.body) { chunks.push(c); got += c.length; onProgress && onProgress(got, total); }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.writeFile(dest, Buffer.concat(chunks));
}
// entry = the version (e.g. {kind:"fabric", mc:"26.4"}) whose folder receives the file
ipcMain.handle("tinymods:install", async (_e, { item, file, entry }) => {
  const prog = (got, total) => send("install", { id: item.id, got, total });
  if (item.type === "plugin") {
    const r = await dialog.showOpenDialog(win, { title: "Dossier plugins de ton serveur", properties: ["openDirectory"] });
    if (r.canceled) return { canceled: true };
    await download(file.url, path.join(r.filePaths[0], file.filename), prog);
    return { path: r.filePaths[0] };
  }
  if (item.type === "modpack") {
    const cat = await (await fetch(CATALOG_URL + "?t=" + Date.now())).json();
    const target = { kind: (file.loaders || ["vanilla"])[0], mc: file.game_versions[0] };
    for (const ref of file.includes || []) {
      const it = cat.items.find((x) => x.id === ref);
      const f = it && (it.files.find((x) => x.game_versions.includes(target.mc)) || it.files[0]);
      if (f) await download(f.url, path.join(gameDir(target), FOLDERS[it.type] || "mods", f.filename), prog);
    }
    return { entry: target };
  }
  if (!entry) throw new Error("Choisis une version.");
  const dest = path.join(gameDir(entry), FOLDERS[item.type] || "mods", file.filename);
  await download(file.url, dest, prog);
  return { path: dest };
});
ipcMain.handle("tinymods:remove", async (_e, { entry, folder, name }) => {
  await fsp.rm(path.join(gameDir(entry), folder, path.basename(name)), { force: true });
  return true;
});
ipcMain.handle("open:external", (_e, url) => /^https:\/\//.test(url) && shell.openExternal(url));

// ---------- app ----------
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.whenReady().then(async () => { await createWindow(); setupUpdater(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
