# Cricket Manager for Mac

A small Electron app that opens the live game page in its own window and keeps saves in real files.

- **Updates:** each launch gets the page from https://hallenius.github.io/cricket-manager/, so anything published from `main` is there next time. **Game > Reload and Get Latest Version** (Cmd+R) does it straight away.
- **Offline:** if the page can't be reached within 8 seconds, the app uses the last copy it loaded, or the one shipped inside it.
- **Saves:** `~/Library/Application Support/Cricket Manager/Saves`, one file per season mode, plus the last 10 launches' worth of older copies in `Backups`. **Game > Show Saves in Finder** opens it. Any of these files works with **Load a save file** in the game.

The app itself only needs rebuilding when something in this folder changes.

## Building it

```
npm install                       # in the main folder, once
cd mac-app && npm install         # once
npm start                         # run without packaging (after a package, which makes the built-in copy of the game)
npm test
npm run package                   # makes "out/Cricket Manager-darwin-arm64/Cricket Manager.app"
```

It is built for Apple silicon; use `CM_ARCH=x64 npm run package` for an Intel Mac. The app has an ad-hoc signature, not a paid Apple one, so a copy downloaded from the internet has to be allowed once in System Settings > Privacy & Security.

## Files

| File | What it does |
|---|---|
| `main.cjs` | The window, the menu, and serving the page |
| `preload.cjs` | Replaces the page's `localStorage` with one backed by files, so the game needs no changes |
| `saves.cjs` | Writes the save files safely and keeps backups |
| `page.cjs` | Picks the live page, the last good copy or the built-in one |
| `tools/` | Makes the icon and packages the app |
