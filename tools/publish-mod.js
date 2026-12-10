#!/usr/bin/env node
// Publish (or update) something in TinyMods. Only you can do it: it deploys with YOUR Firebase login.
//
// Example:
//   npm run publish-mod -- --file ../my-mod-1.1.0.jar --id my-mod --type mod --title "My Mod" ^
//     --version 1.1.0 --mc 26.4 --loaders fabric,quilt --summary "What it does" --icon ./icon.png
//
// --type     mod | resourcepack | datapack | shader | modpack | plugin
// --mc       Minecraft versions, comma separated (26.4,26.3)
// --loaders  fabric,quilt,forge,neoforge (mods only)
// --includes for a modpack: ids of TinyMods items to install, comma separated
// Optional: --description "long text"  --gallery img1.png,img2.png  --author name  --source URL --issues URL --wiki URL  --nodeploy
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) { const k = argv[i].slice(2); args[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; }
const need = ["file", "id", "type", "version", "mc"];
for (const k of need) if (!args[k]) { console.error(`Il manque --${k}. Lis l'exemple en haut de tools/publish-mod.js`); process.exit(1); }
const TYPES = ["mod", "resourcepack", "datapack", "shader", "modpack", "plugin"];
if (!TYPES.includes(args.type)) { console.error("--type doit être : " + TYPES.join(", ")); process.exit(1); }

const SITE = path.join(__dirname, "..", "site");
const PUB = path.join(SITE, "public", "tinymods");
const BASE = "https://tinylauncher.web.app/tinymods";
const id = args.id.toLowerCase().replace(/[^a-z0-9-]/g, "-");
const catFile = path.join(PUB, "catalog.json");
const cat = fs.existsSync(catFile) ? JSON.parse(fs.readFileSync(catFile, "utf8")) : { items: [] };
let item = cat.items.find((x) => x.id === id);
const today = new Date().toISOString().slice(0, 10);
if (!item) { item = { id, files: [], gallery: [], links: {} }; cat.items.push(item); }

const copy = (src, sub) => {
  const dir = path.join(PUB, sub, id); fs.mkdirSync(dir, { recursive: true });
  const name = path.basename(src); fs.copyFileSync(src, path.join(dir, name));
  return `${BASE}/${sub}/${id}/${encodeURIComponent(name)}`;
};

Object.assign(item, {
  type: args.type,
  title: args.title || item.title || id,
  author: args.author || item.author || "luciencard",
  summary: args.summary || item.summary || "",
  description: args.description || item.description || "",
  updated: today,
});
if (args.icon) item.icon = copy(args.icon, "img");
if (args.gallery) item.gallery = String(args.gallery).split(",").map((g) => copy(g.trim(), "img"));
if (args.source) item.links["Code source"] = args.source;
if (args.issues) item.links["Signaler un bug"] = args.issues;
if (args.wiki) item.links["Wiki"] = args.wiki;

const buf = fs.readFileSync(args.file);
const file = {
  version: args.version,
  filename: path.basename(args.file),
  url: copy(args.file, "files"),
  game_versions: String(args.mc).split(",").map((s) => s.trim()),
  loaders: args.loaders ? String(args.loaders).split(",").map((s) => s.trim()) : [],
  size: buf.length,
  sha1: crypto.createHash("sha1").update(buf).digest("hex"),
};
if (args.includes) file.includes = String(args.includes).split(",").map((s) => s.trim());
// same filename or same version + loaders replaces the old file
item.files = item.files.filter((f) => f.filename !== file.filename && !(f.version === file.version && f.loaders.join() === file.loaders.join()));
item.files.unshift(file);
cat.updated = today;
fs.writeFileSync(catFile, JSON.stringify(cat, null, 1));
console.log(`TinyMods : ${item.title} ${file.version} ajouté (${file.game_versions.join(", ")}).`);

if (!args.nodeploy) {
  execSync("firebase deploy --only hosting:tinylauncher --project grabberhub", { cwd: SITE, stdio: "inherit" });
  console.log("En ligne. Le launcher l'affiche à la prochaine ouverture de TinyMods.");
}
