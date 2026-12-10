import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, signInWithPopup, OAuthProvider, signOut,
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

// Firebase project "grabberhub" (public web config)
const auth = getAuth(initializeApp({
  apiKey: "AIzaSyAc5otaD4JJEZSGsNAQ3IQWc0tSg_fIZVQ",
  authDomain: "grabberhub.firebaseapp.com",
  projectId: "grabberhub",
  storageBucket: "grabberhub.firebasestorage.app",
  messagingSenderId: "258396212863",
  appId: "1:258396212863:web:4a11907a5c0fa25793794a",
}));
auth.languageCode = "fr";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const KIND = { vanilla: "Release", snapshot: "Snapshot", forge: "Forge", neoforge: "NeoForge", fabric: "Fabric", quilt: "Quilt" };
const TYPE = { mod: "Mods", resourcepack: "Resource Packs", datapack: "Data Packs", shader: "Shaders", modpack: "Modpacks", plugin: "Plugins" };
const head = (name) => `https://mc-heads.net/avatar/${encodeURIComponent(name)}/64`;
const key = (e) => e && `${e.kind}:${e.mc}`;
const S = { entries: [], entry: null, filter: "all", cat: "mod", catalog: null, settings: {} };

function toast(msg, bad) {
  const t = $("#toast"); t.textContent = msg; t.classList.toggle("bad", !!bad); t.classList.remove("hidden");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 4000);
}
function nice(e) {
  const m = String(e?.code || e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  const map = {
    "auth/invalid-credential": "Email ou mot de passe incorrect.",
    "auth/invalid-email": "Adresse email invalide.",
    "auth/email-already-in-use": "Cet email a déjà un compte.",
    "auth/weak-password": "Le mot de passe doit faire au moins 6 caractères.",
    "auth/popup-closed-by-user": "Fenêtre de connexion fermée.",
    "auth/operation-not-allowed": "Ce mode de connexion n'est pas activé sur le serveur.",
    "auth/network-request-failed": "Pas de connexion internet.",
    "error.gui.closed": "Fenêtre de connexion fermée.",
    "error.auth.minecraft.profile": "Ce compte ne possède pas Minecraft: Java Edition.",
  };
  for (const k in map) if (m.includes(k)) return map[k];
  return m;
}

// ================= login =================
let mode = "login";
$$("#emailForm button[type=submit]").forEach((b) => b.addEventListener("click", () => (mode = b.dataset.mode)));
$("#emailForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#email").value.trim(), pw = $("#password").value;
  try { mode === "signup" ? await createUserWithEmailAndPassword(auth, email, pw) : await signInWithEmailAndPassword(auth, email, pw); }
  catch (err) { $("#loginError").textContent = nice(err); }
});
$("#forgot").onclick = async (e) => {
  e.preventDefault();
  const email = $("#email").value.trim();
  if (!email) return ($("#loginError").textContent = "Écris ton email d'abord.");
  try { await sendPasswordResetEmail(auth, email); toast("Email de réinitialisation envoyé."); } catch (err) { $("#loginError").textContent = nice(err); }
};
$("#msLogin").onclick = () => signInWithPopup(auth, new OAuthProvider("microsoft.com")).catch((err) => ($("#loginError").textContent = nice(err)));
$("#anonLogin").onclick = () => signInAnonymously(auth).catch((err) => ($("#loginError").textContent = nice(err)));
$("#logout").onclick = () => signOut(auth);

onAuthStateChanged(auth, (user) => {
  $("#login").classList.toggle("hidden", !!user);
  for (const id of ["#main", "#bottom", "#tabs"]) $(id).classList.toggle("hidden", !user);
  if (user) boot(user);
});

// ================= boot =================
let booted = false;
async function boot(user) {
  $("#tlAccount").textContent = user.isAnonymous ? "Connecté sans compte. Crée un compte pour garder tes réglages." : "Connecté : " + (user.email || user.displayName);
  if (booted) return;
  booted = true;
  const info = await tiny.info();
  $("#about").innerHTML = `TinyLauncher ${esc(info.version)}. Les mises à jour se font automatiquement.<br>Dossier : ${esc(info.root)}`;
  S.settings = await tiny.settings();
  bindSettings();
  loadAccounts();
  loadNews();
  await loadVersions();
}

// ---- tabs ----
function go(page) {
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.page === page));
  $$(".page").forEach((p) => p.classList.toggle("hidden", p.id !== "page-" + page));
  if (page === "mods") loadCatalog();
}
$$("#tabs button").forEach((b) => (b.onclick = () => go(b.dataset.page)));
document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) go(g.dataset.go); });

// ================= versions =================
async function loadVersions() {
  let cat;
  try { cat = await tiny.catalogVersions(); } catch { $("#vbName").textContent = "Hors ligne"; return; }
  const order = new Map(cat.releases.map((v, i) => [v, i]));
  const list = [];
  for (const mc of cat.releases) {
    list.push({ kind: "vanilla", mc });
    if (cat.forge[mc]) list.push({ kind: "forge", mc, loader: cat.forge[mc] });
    if (cat.neoforge[mc]) list.push({ kind: "neoforge", mc, loader: cat.neoforge[mc] });
    if (cat.fabric.includes(mc)) list.push({ kind: "fabric", mc });
    if (cat.quilt.includes(mc)) list.push({ kind: "quilt", mc });
  }
  for (const mc of cat.snapshots) list.push({ kind: "snapshot", mc });
  S.entries = list; S.order = order;
  const last = await tiny.lastEntry();
  setEntry(list.find((e) => key(e) === key(last)) || list[0]);
  renderVersionList();
}
function setEntry(e) {
  S.entry = e;
  $("#vbKind").className = "kind-tag " + e.kind; $("#vbKind").textContent = KIND[e.kind];
  $("#vbName").textContent = e.mc + (e.loader ? "  ·  " + e.loader : "");
  $("#homeKind").className = "kind-tag " + e.kind; $("#homeKind").textContent = KIND[e.kind];
  $("#homeVersion").textContent = (e.kind === "vanilla" || e.kind === "snapshot" ? "Minecraft " : KIND[e.kind] + " ") + e.mc;
  $("#homeSub").textContent = e.kind === "vanilla" ? "Le jeu officiel, sans mods." : e.kind === "snapshot" ? "Version de test de Mojang." : `Avec ${KIND[e.kind]}${e.loader ? " " + e.loader : ""}. Ajoute des mods depuis TinyMods.`;
}
function renderVersionList() {
  const q = $("#vSearch").value.trim().toLowerCase();
  const rows = S.entries.filter((e) => (S.filter === "all" ? e.kind !== "snapshot" : e.kind === S.filter) && (!q || (KIND[e.kind] + " " + e.mc).toLowerCase().includes(q)));
  $("#vList").innerHTML = rows.slice(0, 400).map((e, i) => `<div class="vp-row ${key(e) === key(S.entry) ? "sel" : ""}" data-i="${S.entries.indexOf(e)}">
    <span class="kind-tag ${e.kind}">${KIND[e.kind]}</span>${esc(e.mc)}<small>${esc(e.loader || "")}</small></div>`).join("") || '<p class="empty">Aucune version.</p>';
}
$("#versionBtn").onclick = (e) => { e.stopPropagation(); $("#versionPop").classList.toggle("hidden"); if (!$("#versionPop").classList.contains("hidden")) { $("#vSearch").focus(); renderVersionList(); } };
$("#versionPop").addEventListener("click", (e) => e.stopPropagation());
document.addEventListener("click", () => $("#versionPop").classList.add("hidden"));
$("#vSearch").oninput = renderVersionList;
$$("#vChips button").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; $$("#vChips button").forEach((x) => x.classList.toggle("on", x === b)); renderVersionList(); }));
$("#vList").onclick = (e) => { const r = e.target.closest(".vp-row"); if (!r) return; setEntry(S.entries[+r.dataset.i]); $("#versionPop").classList.add("hidden"); };
$("#logBtn").onclick = (e) => { e.stopPropagation(); $("#logs").classList.toggle("hidden"); };
$("#folderBtn").onclick = () => S.entry && tiny.openFolder(S.entry);
$("#openRoot").onclick = () => tiny.openFolder(null);

// ================= play =================
$("#playBtn").onclick = async () => {
  if (!S.entry) return;
  $("#playBtn").disabled = true; $("#playBtn").textContent = "...";
  $("#progress").classList.remove("hidden"); $("#log").textContent = "";
  try { await tiny.launch(S.entry); }
  catch (e) { toast(nice(e), true); resetPlay(); if (/compte Minecraft/.test(nice(e))) go("settings"); }
};
function resetPlay() { $("#playBtn").disabled = false; $("#playBtn").textContent = "JOUER"; $("#progress").classList.add("hidden"); }
tiny.onLaunch((p) => {
  if (p.step === "closed") return resetPlay();
  if (p.step === "running") { $("#progressText").textContent = "Le jeu est lancé."; $("#progressBar").style.width = "100%"; $("#playBtn").textContent = "EN JEU"; return; }
  $("#progressText").textContent = p.step + (p.total ? `  ${p.done} / ${p.total}` : "");
  $("#progressBar").style.width = p.total ? Math.round((p.done / p.total) * 100) + "%" : "8%";
});
tiny.onLog((l) => { const el = $("#log"); el.textContent = (el.textContent + l + "\n").slice(-60000); el.scrollTop = el.scrollHeight; });

// ================= auto update =================
tiny.onUpdate((u) => {
  const box = $("#updateBox"); box.classList.remove("hidden");
  if (u.state === "downloading") box.textContent = `Mise à jour${u.version ? " " + u.version : ""} en cours${u.percent != null ? " : " + u.percent + " %" : "…"}`;
  else if (u.state === "ready") { box.innerHTML = `TinyLauncher <b>${esc(u.version)}</b> est prêt.<button class="btn green sm" id="upd">Redémarrer maintenant</button>`; $("#upd").onclick = () => tiny.installUpdate(); }
  else box.classList.add("hidden");
});

// ================= accounts =================
async function loadAccounts(list) {
  const acc = list || (await tiny.mcAccounts());
  $("#mcAccounts").innerHTML = acc.length ? acc.map((a) => `<div class="acc ${a.selected ? "sel" : ""}"><img src="${head(a.name)}" alt=""><span>${esc(a.name)}</span>
    ${a.selected ? '<small class="muted">actif</small>' : `<button class="btn sm" data-use="${a.uuid}">Utiliser</button>`}
    <button class="icon-x" data-out="${a.uuid}" title="Retirer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`).join("")
    : '<p class="muted small">Aucun compte pour l\'instant.</p>';
  const sel = acc.find((a) => a.selected);
  $("#accHead").src = sel ? head(sel.name) : "img/icon.png";
  $("#accName").textContent = sel ? sel.name : "Pas de compte";
  $("#accSub").textContent = sel ? "Compte Microsoft" : "Ajouter un compte";
}
$("#accountBtn").onclick = () => go("settings");
$("#mcAdd").onclick = async () => { try { loadAccounts(await tiny.mcLogin()); toast("Compte ajouté."); } catch (e) { toast(nice(e), true); } };
$("#mcAccounts").onclick = async (e) => {
  const u = e.target.closest("[data-use]")?.dataset.use, o = e.target.closest("[data-out]")?.dataset.out;
  if (u) loadAccounts(await tiny.mcSelect(u));
  if (o) loadAccounts(await tiny.mcLogout(o));
};

// ================= settings =================
function bindSettings() {
  const s = S.settings, save = () => tiny.saveSettings(s);
  $("#ram").value = s.ram; $("#ramVal").textContent = s.ram; $("#closeOnPlay").checked = !!s.closeOnPlay;
  $("#ram").oninput = () => { s.ram = +$("#ram").value; $("#ramVal").textContent = s.ram; };
  $("#ram").onchange = save;
  $("#closeOnPlay").onchange = () => { s.closeOnPlay = $("#closeOnPlay").checked; save(); };
}

// ================= TinyMods =================
async function fetchCatalog() { if (!S.catalog) S.catalog = await tiny.catalog(); return S.catalog; }
async function loadNews() {
  try {
    const c = await fetchCatalog();
    const items = [...c.items].sort((a, b) => (b.updated || "").localeCompare(a.updated || "")).slice(0, 8);
    $("#news").innerHTML = items.map((i) => `<div class="news-item" data-open="${i.id}"><img src="${esc(i.icon)}" alt=""><div><b>${esc(i.title)}</b><span>${esc(i.summary)}</span></div></div>`).join("") || '<p class="muted small">Rien pour l\'instant.</p>';
  } catch { $("#news").innerHTML = '<p class="muted small">TinyMods est injoignable.</p>'; }
}
$("#news").onclick = (e) => { const it = e.target.closest("[data-open]"); if (it) detail(S.catalog.items.find((x) => x.id === it.dataset.open)); };
async function loadCatalog() {
  try { S.catalog = await tiny.catalog(); renderMods(); } catch (e) { $("#modList").innerHTML = `<p class="empty">${esc(nice(e))}</p>`; }
}
$$("#cats button").forEach((b) => (b.onclick = () => { S.cat = b.dataset.cat; $$("#cats button").forEach((x) => x.classList.toggle("on", x === b)); renderMods(); }));
$("#search").oninput = renderMods;
function renderMods() {
  if (!S.catalog) return;
  $("#catTitle").textContent = TYPE[S.cat];
  const q = $("#search").value.toLowerCase();
  const items = S.catalog.items.filter((i) => i.type === S.cat && (!q || (i.title + " " + i.summary).toLowerCase().includes(q)));
  $("#modList").innerHTML = items.map((i) => {
    const vers = [...new Set(i.files.flatMap((f) => f.game_versions))];
    const loaders = [...new Set(i.files.flatMap((f) => f.loaders || []))];
    return `<div class="mod" data-id="${i.id}"><img src="${esc(i.icon)}" alt="">
      <div><h3>${esc(i.title)}<small>par ${esc(i.author)}</small></h3><p>${esc(i.summary)}</p>
      <div class="tags">${vers.slice(0, 4).map((v) => `<span class="tag">${esc(v)}</span>`).join("")}${loaders.map((l) => `<span class="kind-tag ${l}">${esc(KIND[l] || l)}</span>`).join("")}</div></div>
      <button class="btn green" data-install>Installer</button></div>`;
  }).join("") || `<p class="empty">Aucun contenu dans ${TYPE[S.cat]} pour l'instant.</p>`;
}
$("#modList").onclick = (e) => {
  const card = e.target.closest(".mod"); if (!card) return;
  const item = S.catalog.items.find((i) => i.id === card.dataset.id);
  e.target.closest("[data-install]") ? installFlow(item) : detail(item);
};
function modal(html) { $("#modalBox").innerHTML = html; $("#modal").classList.remove("hidden"); }
const closeModal = () => $("#modal").classList.add("hidden");
$("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal") closeModal(); });

function detail(item) {
  modal(`<div class="detail-head"><img src="${esc(item.icon)}" alt=""><div><h3 style="margin:0">${esc(item.title)}</h3><small class="muted">par ${esc(item.author)} · ${TYPE[item.type]}</small></div></div>
    <p class="desc">${esc(item.description || item.summary)}</p>
    ${item.gallery?.length ? `<div class="gallery">${item.gallery.map((g) => `<img src="${esc(g)}" alt="">`).join("")}</div>` : ""}
    <div class="tags">${Object.entries(item.links || {}).map(([k, u]) => `<a href="#" class="tag" data-link="${esc(u)}">${esc(k)}</a>`).join("")}</div>
    <div class="modal-actions"><button class="btn" id="dClose">Fermer</button><button class="btn green" id="dInstall">Installer</button></div>`);
  $$("#modalBox [data-link]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); tiny.openExternal(a.dataset.link); }));
  $("#dClose").onclick = closeModal;
  $("#dInstall").onclick = () => installFlow(item);
}
// entries of the version list where this file fits
function targetsFor(item, file) {
  const needLoader = item.type === "mod";
  return S.entries.filter((e) => file.game_versions.includes(e.mc) && (needLoader ? (file.loaders || []).includes(e.kind) : e.kind !== "snapshot"));
}
async function installFlow(item) {
  if (item.type === "plugin" || item.type === "modpack") return doInstall(item, item.files[0], null);
  const fits = item.files.find((f) => targetsFor(item, f).some((e) => key(e) === key(S.entry)));
  if (fits) return doInstall(item, fits, S.entry); // works with the version picked at the bottom
  const options = item.files.flatMap((f) => targetsFor(item, f).map((e) => ({ f, e })));
  modal(`<h3>Installer ${esc(item.title)}</h3>
    <p class="muted small" style="margin:0 0 12px">Ce contenu ne marche pas avec ${esc(KIND[S.entry.kind] + " " + S.entry.mc)}. Choisis une version compatible :</p>
    <div class="stack">${options.map((o, i) => `<button class="btn pick" data-o="${i}"><span><span class="kind-tag ${o.e.kind}">${KIND[o.e.kind]}</span> ${esc(o.e.mc)}</span><small class="muted">${esc(o.f.version)}</small></button>`).join("") || '<p class="muted">Aucune version compatible dans la liste.</p>'}</div>
    <div class="modal-actions"><button class="btn" id="xClose">Fermer</button></div>`);
  $("#xClose").onclick = closeModal;
  $$("#modalBox [data-o]").forEach((b) => (b.onclick = () => { const o = options[+b.dataset.o]; setEntry(o.e); doInstall(item, o.f, o.e); }));
}
async function doInstall(item, file, entry) {
  closeModal();
  toast("Téléchargement de " + item.title + "…");
  try {
    const r = await tiny.install({ item, file, entry });
    if (r.canceled) return;
    if (r.entry) { const e = S.entries.find((x) => key(x) === key(r.entry)); if (e) setEntry(e); toast(`Modpack installé sur ${KIND[r.entry.kind]} ${r.entry.mc}.`); }
    else toast(`${item.title} est installé sur ${entry ? KIND[entry.kind] + " " + entry.mc : "ton serveur"}.`);
  } catch (e) { toast(nice(e), true); }
}
