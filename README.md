# TinyLauncher

A small Minecraft launcher: every release from 1.0 to 26.4, with Forge, NeoForge, Fabric and Quilt, plus **TinyMods**, a hand-picked library of mods, resource packs, data packs, shaders, modpacks and plugins.

**Download:** https://tinylauncher.web.app

- Playing requires a Microsoft account that owns Minecraft: Java Edition.
- Java is downloaded automatically (same runtimes as the official launcher).
- The launcher updates itself from GitHub Releases.

## Development
```
npm install
npm start
```

## Release a new version
1. Change `"version"` in `package.json` (e.g. `1.0.1`).
2. `git commit -am "1.0.1" && git tag v1.0.1 && git push --follow-tags`
3. GitHub Actions builds `.exe`, `.dmg`, `.AppImage` and publishes them. Installed launchers update on their own.

## Publish to TinyMods
```
npm run publish-mod -- --file path/to/mod.jar --id my-mod --type mod --title "My Mod" --version 1.0.0 --mc 26.4 --loaders fabric,quilt --summary "..." --icon icon.png
```
Only the owner of the Firebase project can deploy, so only you can publish.

Not affiliated with Mojang or Microsoft.
