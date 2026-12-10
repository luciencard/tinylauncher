// Downloads the same Java runtimes the official launcher uses (from Mojang's servers).
const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const crypto = require("crypto");

const ALL = "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";

function platformKey() {
  const a = process.arch;
  if (process.platform === "win32") return a === "arm64" ? "windows-arm64" : a === "ia32" ? "windows-x86" : "windows-x64";
  if (process.platform === "darwin") return a === "arm64" ? "mac-os-arm64" : "mac-os";
  return a === "ia32" ? "linux-i386" : "linux";
}

function javaBin(home) {
  if (process.platform === "win32") return path.join(home, "bin", "javaw.exe");
  if (process.platform === "darwin") return path.join(home, "jre.bundle", "Contents", "Home", "bin", "java");
  return path.join(home, "bin", "java");
}

async function sha1(file) {
  return new Promise((res, rej) => {
    const h = crypto.createHash("sha1");
    fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej);
  });
}

async function ensure(root, component, onProgress) {
  const key = platformKey();
  const home = path.join(root, "runtime", component, key);
  const bin = javaBin(home);
  const marker = path.join(home, ".ready");
  if (fs.existsSync(marker) && fs.existsSync(bin)) return bin;

  const all = await (await fetch(ALL)).json();
  let entry = all[key] && all[key][component] && all[key][component][0];
  // Apple Silicon: fall back to the Intel build (Rosetta) when no arm64 build exists
  if (!entry && key === "mac-os-arm64") entry = all["mac-os"][component] && all["mac-os"][component][0];
  if (!entry) throw new Error(`Java (${component}) n'est pas disponible pour ${key}.`);
  const files = (await (await fetch(entry.manifest.url)).json()).files;
  const list = Object.entries(files);
  const todo = list.filter(([, f]) => f.type === "file");
  let done = 0;

  for (const [rel, f] of list) if (f.type === "directory") await fsp.mkdir(path.join(home, rel), { recursive: true });
  const queue = todo.slice();
  async function worker() {
    while (queue.length) {
      const [rel, f] = queue.shift();
      const dest = path.join(home, rel);
      const raw = f.downloads.raw;
      if (!(fs.existsSync(dest) && (await sha1(dest)) === raw.sha1)) {
        const buf = Buffer.from(await (await fetch(raw.url)).arrayBuffer());
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, buf);
        if (f.executable && process.platform !== "win32") await fsp.chmod(dest, 0o755);
      }
      done++;
      onProgress && onProgress({ done, total: todo.length });
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  for (const [rel, f] of list) {
    if (f.type === "link" && process.platform !== "win32") {
      const p = path.join(home, rel);
      try { await fsp.unlink(p); } catch {}
      await fsp.symlink(f.target, p).catch(() => {});
    }
  }
  await fsp.writeFile(marker, component);
  return bin;
}

module.exports = { ensure };
