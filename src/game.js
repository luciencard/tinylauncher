// TinyLauncher game core: version lists, loader installs (Fabric, Quilt, Forge, NeoForge) and launching.
// Works like the official launcher: Mojang version JSONs, inheritsFrom merging, libraries, natives, assets.
const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const AdmZip = require("adm-zip");
const java = require("./java");

const MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const OS = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "osx" : "linux";
const SEP = process.platform === "win32" ? ";" : ":";

const getJson = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status} : ${url}`); return r.json(); };
const exists = (p) => fs.existsSync(p);
async function sha1(file) {
  return new Promise((res, rej) => { const h = crypto.createHash("sha1"); fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });
}
async function download(url, dest, hash) {
  if (exists(dest) && (!hash || (await sha1(dest)) === hash)) return false;
  let err;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status} : ${url}`);
      const buf = Buffer.from(await r.arrayBuffer());
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, buf);
      return true;
    } catch (e) { err = e; }
  }
  throw err;
}
async function pool(items, n, fn) {
  const q = items.slice(); const workers = Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); }); await Promise.all(workers);
}

// ---------------- version catalog ----------------
let cache = null;
async function catalog(force) {
  if (cache && !force) return cache;
  const m = await getJson(MANIFEST);
  const releases = []; const snapshots = [];
  for (const v of m.versions) {
    if (v.type === "release") releases.push(v.id); else if (v.type === "snapshot") snapshots.push(v.id);
    if (v.id === "1.0") break;
  }
  const safe = (p) => p.catch(() => null);
  const [fabric, quilt, forge, neo] = await Promise.all([
    safe(getJson("https://meta.fabricmc.net/v2/versions/game")),
    safe(getJson("https://meta.quiltmc.org/v3/versions/game")),
    safe(getJson("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")),
    safe(getJson("https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge")),
  ]);
  const inRel = (id) => releases.includes(id);
  const forgeMap = {};
  if (forge) for (const [k, v] of Object.entries(forge.promos)) {
    const [mc, kind] = [k.slice(0, k.lastIndexOf("-")), k.slice(k.lastIndexOf("-") + 1)];
    if (inRel(mc) && (kind === "recommended" || !forgeMap[mc])) forgeMap[mc] = v;
  }
  const neoMap = {};
  if (neo) for (const v of neo.versions) {
    if (/craftmine|^0\./.test(v)) continue;
    const p = v.split("-")[0].split(".");
    const mc = +p[0] >= 25 ? p[0] + "." + p[1] + (p[2] !== "0" ? "." + p[2] : "") : "1." + p[0] + (p[1] !== "0" ? "." + p[1] : "");
    if (inRel(mc)) neoMap[mc] = v; // list is oldest -> newest, keep the newest
  }
  cache = {
    latest: m.latest.release,
    releases, snapshots,
    fabric: (fabric || []).filter((g) => inRel(g.version)).map((g) => g.version),
    quilt: (quilt || []).filter((g) => inRel(g.version)).map((g) => g.version),
    forge: forgeMap, neoforge: neoMap,
    urls: Object.fromEntries(m.versions.map((v) => [v.id, v.url])),
  };
  return cache;
}

// ---------------- version json ----------------
const vdir = (root, id) => path.join(root, "versions", id);
const vjsonPath = (root, id) => path.join(vdir(root, id), id + ".json");
async function ensureVanillaJson(root, id) {
  const p = vjsonPath(root, id);
  if (!exists(p)) {
    const cat = await catalog();
    if (!cat.urls[id]) throw new Error("Version inconnue : " + id);
    await download(cat.urls[id], p);
  }
  return JSON.parse(await fsp.readFile(p, "utf8"));
}
async function resolve(root, id) {
  const p = vjsonPath(root, id);
  const json = exists(p) ? JSON.parse(await fsp.readFile(p, "utf8")) : await ensureVanillaJson(root, id);
  if (!json.inheritsFrom) return json;
  const parent = await resolve(root, json.inheritsFrom);
  const merged = { ...parent, ...json };
  merged.libraries = [...(json.libraries || []), ...(parent.libraries || [])];
  if (parent.arguments || json.arguments) merged.arguments = {
    game: [...(parent.arguments?.game || []), ...(json.arguments?.game || [])],
    jvm: [...(parent.arguments?.jvm || []), ...(json.arguments?.jvm || [])],
  };
  merged.jar = json.jar || parent.jar || parent.id;
  for (const k of ["assetIndex", "assets", "downloads", "javaVersion"]) if (!json[k]) merged[k] = parent[k];
  delete merged.inheritsFrom;
  return merged;
}

// ---------------- rules / libraries ----------------
function allowed(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let ok = false;
  for (const r of rules) {
    let match = true;
    if (r.os) {
      if (r.os.name && r.os.name !== OS) match = false;
      if (r.os.arch && r.os.arch === "x86" && process.arch !== "ia32") match = false;
    }
    if (r.features) for (const [k, v] of Object.entries(r.features)) if (!!features[k] !== v) match = false;
    if (match) ok = r.action === "allow";
  }
  return ok;
}
function mavenPath(name) {
  const [g, a, v, cls] = name.split(":");
  let ver = v, ext = "jar";
  if (ver.includes("@")) [ver, ext] = ver.split("@");
  let c = cls;
  if (c && c.includes("@")) [c, ext] = c.split("@");
  return `${g.replace(/\./g, "/")}/${a}/${ver}/${a}-${ver}${c ? "-" + c : ""}.${ext}`;
}
function libraryFiles(json, root) {
  const libDir = path.join(root, "libraries");
  const cp = []; const natives = []; const jobs = []; const seen = new Set();
  for (const lib of json.libraries || []) {
    if (!allowed(lib.rules)) continue;
    const key = lib.name.split(":").slice(0, 2).join(":") + (lib.name.split(":")[3] ? ":" + lib.name.split(":")[3] : "");
    if (seen.has(key)) continue; // child (loader) libraries win over the parent's
    seen.add(key);
    const art = lib.downloads?.artifact;
    if (art || !lib.natives) {
      const rel = art?.path || mavenPath(lib.name);
      const url = art ? art.url : (lib.url || "https://libraries.minecraft.net/").replace(/^http:/, "https:").replace(/\/?$/, "/") + rel;
      const file = path.join(libDir, rel);
      if (url) jobs.push({ url, file, sha1: art?.sha1 });
      if (lib.name.includes(":natives-")) natives.push(file); else cp.push(file);
      if (lib.name.includes(":natives-")) cp.push(file);
    }
    if (lib.natives && lib.natives[OS]) {
      const cls = lib.natives[OS].replace("${arch}", process.arch === "ia32" ? "32" : "64");
      const n = lib.downloads?.classifiers?.[cls];
      const rel = n?.path || mavenPath(lib.name + ":" + cls);
      const file = path.join(libDir, rel);
      jobs.push({ url: n ? n.url : "https://libraries.minecraft.net/" + rel, file, sha1: n?.sha1 });
      natives.push(file);
    }
  }
  return { cp, natives, jobs };
}

// ---------------- assets ----------------
async function assets(root, json, gameDir, progress) {
  const idx = json.assetIndex;
  if (!idx) return { dir: path.join(root, "assets"), legacy: null };
  const idxFile = path.join(root, "assets", "indexes", idx.id + ".json");
  await download(idx.url, idxFile, idx.sha1);
  const index = JSON.parse(await fsp.readFile(idxFile, "utf8"));
  const objs = Object.entries(index.objects);
  let done = 0;
  await pool(objs, 16, async ([, o]) => {
    const sub = o.hash.slice(0, 2);
    await download(`https://resources.download.minecraft.net/${sub}/${o.hash}`, path.join(root, "assets", "objects", sub, o.hash), o.hash);
    if (++done % 50 === 0 || done === objs.length) progress("Ressources du jeu", done, objs.length);
  });
  let legacy = null;
  if (index.virtual || index.map_to_resources) {
    legacy = index.map_to_resources ? path.join(gameDir, "resources") : path.join(root, "assets", "virtual", idx.id);
    for (const [name, o] of objs) {
      const dest = path.join(legacy, name);
      if (!exists(dest)) { await fsp.mkdir(path.dirname(dest), { recursive: true }); await fsp.copyFile(path.join(root, "assets", "objects", o.hash.slice(0, 2), o.hash), dest); }
    }
  }
  return { dir: path.join(root, "assets"), legacy };
}

// ---------------- loaders ----------------
async function installFabricLike(root, kind, mc) {
  const base = kind === "fabric" ? "https://meta.fabricmc.net/v2" : "https://meta.quiltmc.org/v3";
  const list = await getJson(`${base}/versions/loader/${mc}`);
  if (!list.length) throw new Error(`${kind} n'existe pas pour ${mc}`);
  const pick = list.find((x) => x.loader.stable !== false) || list[0];
  const profile = await getJson(`${base}/versions/loader/${mc}/${pick.loader.version}/profile/json`);
  await fsp.mkdir(vdir(root, profile.id), { recursive: true });
  await fsp.writeFile(vjsonPath(root, profile.id), JSON.stringify(profile));
  return profile.id;
}

async function installForgeLike(root, kind, mc, loaderVer, javaPath, progress) {
  const id = kind === "forge" ? `${mc}-forge-${loaderVer}` : `neoforge-${loaderVer}`;
  const marker = path.join(root, "versions", `.${kind}-${mc}-${loaderVer}`);
  if (exists(marker)) return (await fsp.readFile(marker, "utf8")).trim();

  // vanilla jar + json must exist before the installer runs
  await ensureVanillaJson(root, mc);
  const vj = await resolve(root, mc);
  await download(vj.downloads.client.url, path.join(vdir(root, mc), mc + ".jar"), vj.downloads.client.sha1);
  const lp = path.join(root, "launcher_profiles.json");
  if (!exists(lp)) await fsp.writeFile(lp, JSON.stringify({ profiles: {}, selectedProfile: "", clientToken: "" }));

  const urls = kind === "forge"
    ? [`https://maven.minecraftforge.net/net/minecraftforge/forge/${mc}-${loaderVer}/forge-${mc}-${loaderVer}-installer.jar`,
       `https://maven.minecraftforge.net/net/minecraftforge/forge/${mc}-${loaderVer}-${mc}/forge-${mc}-${loaderVer}-${mc}-installer.jar`]
    : [`https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVer}/neoforge-${loaderVer}-installer.jar`];
  const inst = path.join(root, "cache", `${kind}-${mc}-${loaderVer}-installer.jar`);
  let ok = false;
  for (const u of urls) { try { await download(u, inst); ok = true; break; } catch {} }
  if (!ok) throw new Error(`Impossible de télécharger ${kind} ${loaderVer}`);

  const before = new Set(exists(path.join(root, "versions")) ? await fsp.readdir(path.join(root, "versions")) : []);
  const zip = new AdmZip(inst);
  const profileEntry = zip.getEntry("install_profile.json");
  const profile = profileEntry ? JSON.parse(profileEntry.getData().toString("utf8")) : null;

  let newId;
  if (profile && profile.versionInfo) {
    // legacy Forge (1.5 - 1.12.2): write the version json and the universal jar by hand
    const vi = profile.versionInfo;
    newId = vi.id;
    await fsp.mkdir(vdir(root, newId), { recursive: true });
    vi.inheritsFrom = vi.inheritsFrom || mc; vi.jar = vi.jar || mc;
    await fsp.writeFile(vjsonPath(root, newId), JSON.stringify(vi));
    const uni = zip.getEntry(profile.install.filePath);
    const dest = path.join(root, "libraries", mavenPath(profile.install.path));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, uni.getData());
  } else {
    // modern Forge / NeoForge: run the official installer headless
    progress(`Installation de ${kind === "forge" ? "Forge" : "NeoForge"} (1 à 3 min)…`);
    const flags = kind === "forge" ? [["--installClient", root]] : [["--install-client", root], ["--installClient", root]];
    let lastErr = "";
    for (const f of flags) {
      const res = await new Promise((r) => execFile(javaPath.replace(/javaw\.exe$/, "java.exe"), ["-jar", inst, ...f], { cwd: path.join(root, "cache"), maxBuffer: 64 << 20 }, (e, so, se) => r({ e, out: so + se })));
      if (!res.e) { lastErr = ""; break; }
      lastErr = res.out.slice(-1500);
    }
    if (lastErr) throw new Error("L'installateur a échoué :\n" + lastErr);
    const after = await fsp.readdir(path.join(root, "versions"));
    newId = after.find((d) => !before.has(d) && d !== mc) || (exists(vjsonPath(root, id)) ? id : null);
    if (!newId) newId = after.find((d) => d.includes(loaderVer)) || id;
  }
  await fsp.writeFile(marker, newId);
  return newId;
}

// ---------------- launch ----------------
// entry: { kind: 'vanilla'|'snapshot'|'fabric'|'quilt'|'forge'|'neoforge', mc, loader? }
async function launch({ root, gameDir, entry, account, ram, onProgress, onLog, onExit, dryRun }) {
  const progress = (step, done, total) => onProgress({ step, done, total });
  progress("Préparation de " + entry.mc + "…");
  const base = await ensureVanillaJson(root, entry.mc);
  const component = base.javaVersion?.component || "jre-legacy";
  const javaPath = await java.ensure(root, component, (p) => progress("Téléchargement de Java", p.done, p.total));

  let id = entry.mc;
  if (entry.kind === "fabric" || entry.kind === "quilt") { progress("Installation de " + entry.kind + "…"); id = await installFabricLike(root, entry.kind, entry.mc); }
  if (entry.kind === "forge" || entry.kind === "neoforge") id = await installForgeLike(root, entry.kind, entry.mc, entry.loader, javaPath, progress);

  const json = await resolve(root, id);
  // client jar
  const jarId = json.jar || json.id;
  const jarFile = path.join(vdir(root, jarId), jarId + ".jar");
  const jarJson = jarId === entry.mc ? base : await resolve(root, jarId);
  if (jarJson.downloads?.client) await download(jarJson.downloads.client.url, jarFile, jarJson.downloads.client.sha1);

  // libraries
  const libs = libraryFiles(json, root);
  let done = 0;
  await pool(libs.jobs, 8, async (j) => {
    try { await download(j.url, j.file, j.sha1); }
    catch (e) { if (!exists(j.file)) onLog("[TinyLauncher] librairie manquante : " + j.url); }
    progress("Librairies", ++done, libs.jobs.length);
  });

  // natives
  const nativeDir = path.join(root, "natives", id);
  await fsp.rm(nativeDir, { recursive: true, force: true });
  await fsp.mkdir(nativeDir, { recursive: true });
  for (const n of libs.natives) {
    if (!exists(n)) continue;
    try {
      new AdmZip(n).getEntries().forEach((e) => {
        if (e.isDirectory || e.entryName.startsWith("META-INF") || !/\.(dll|so|dylib|jnilib)$/.test(e.entryName)) return;
        fs.writeFileSync(path.join(nativeDir, path.basename(e.entryName)), e.getData());
      });
    } catch {}
  }

  await fsp.mkdir(gameDir, { recursive: true });
  const a = await assets(root, json, gameDir, progress);

  // arguments
  const classpath = [...new Set(libs.cp.filter(exists))];
  classpath.push(jarFile);
  const vars = {
    auth_player_name: account.name, version_name: id, game_directory: gameDir, assets_root: a.dir,
    game_assets: a.legacy || a.dir, assets_index_name: json.assetIndex?.id || json.assets || "legacy",
    auth_uuid: account.uuid, auth_access_token: account.token, auth_session: `token:${account.token}:${account.uuid}`,
    auth_xuid: account.xuid || "0", clientid: account.clientId || "0", user_type: "msa", user_properties: "{}",
    version_type: entry.kind === "snapshot" ? "snapshot" : "release", natives_directory: nativeDir,
    launcher_name: "TinyLauncher", launcher_version: "1.0", classpath: classpath.join(SEP),
    classpath_separator: SEP, library_directory: path.join(root, "libraries"),
  };
  const sub = (s) => s.replace(/\$\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const expand = (arr) => {
    const out = [];
    for (const x of arr || []) {
      if (typeof x === "string") out.push(sub(x));
      else if (allowed(x.rules)) out.push(...[].concat(x.value).map(sub));
    }
    return out;
  };
  let jvm = [`-Xmx${ram}G`, "-Xms512M", "-XX:+UseG1GC", "-Dminecraft.launcher.brand=TinyLauncher", "-Dminecraft.launcher.version=1.0"];
  if (json.arguments?.jvm) jvm.push(...expand(json.arguments.jvm));
  else jvm.push(`-Djava.library.path=${nativeDir}`, "-cp", vars.classpath);
  if (OS === "osx") jvm.push("-XstartOnFirstThread");
  let game = json.arguments?.game ? expand(json.arguments.game) : sub(json.minecraftArguments || "").split(" ").filter(Boolean);
  // drop placeholders that were not filled (quick play, demo...)
  game = game.filter((g, i, arr) => !/\$\{/.test(g) && !(/^--quickPlay|^--demo/.test(g)) && !(/^--quickPlay/.test(arr[i - 1] || "")));
  const args = [...jvm, json.mainClass, ...game];

  if (dryRun) return { javaPath, args, classpath };
  progress("Lancement du jeu…");
  onLog("[TinyLauncher] " + javaPath + " " + args.map((x) => (x === account.token ? "<token>" : x)).join(" ").slice(0, 4000));
  const child = spawn(javaPath, args, { cwd: gameDir, detached: false });
  child.stdout.on("data", (d) => onLog(String(d)));
  child.stderr.on("data", (d) => onLog(String(d)));
  child.on("close", (code) => onExit(code));
  child.on("error", (e) => { onLog(String(e)); onExit(-1); });
  return child;
}

module.exports = { catalog, launch, mavenPath };
