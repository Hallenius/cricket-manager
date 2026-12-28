// Cricket Manager for Mac: a window onto the live game page, with saves in real files.
const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { SaveStore } = require('./saves.cjs');
const { loadGame } = require('./page.cjs');

const LIVE_URL = process.env.CM_URL || 'https://hallenius.github.io/cricket-manager/';
const GAME = 'cricket://game/';

app.setName('Cricket Manager');
if (process.env.CM_DATA) app.setPath('userData', process.env.CM_DATA);
// The app stores no passwords, so it has no need of the Mac's keychain (or its permission pop-up).
app.commandLine.appendSwitch('use-mock-keychain');
protocol.registerSchemesAsPrivileged([{ scheme: 'cricket', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const dataDir = app.getPath('userData');
const savesDir = path.join(dataDir, 'Saves');
const windowFile = path.join(dataDir, 'window.json');

/** @type {BrowserWindow | null} */
let win = null;
/** @type {SaveStore} */
let saves;
let warned = false;

function saveFailed(e) {
  console.error('Save failed:', e);
  if (warned) return;
  warned = true; // once is enough: the game saves after every over
  dialog.showMessageBox({ type: 'warning', message: 'Your game could not be saved', detail: `${e.message}\n\nCheck your Mac has free space. The app will keep trying. To be safe, use the Save button in the game to download a copy.` });
}

function windowBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(windowFile, 'utf8'));
    if (b.width >= 600 && b.height >= 400) return b;
  } catch { /* first launch */ }
  return { width: 1400, height: 900 };
}

function openWindow() {
  win = new BrowserWindow({
    ...windowBounds(), minWidth: 600, minHeight: 400, title: 'Cricket Manager', backgroundColor: '#0f2a1c',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.on('close', () => { try { fs.writeFileSync(windowFile, JSON.stringify(win.getNormalBounds())); } catch { /* not worth stopping for */ } });
  win.on('closed', () => { win = null; });
  // Only the game runs in this window; any web link opens in the normal browser.
  const outside = (url) => { if (/^https?:/.test(url)) void shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url !== GAME) { e.preventDefault(); outside(url); } });
  win.webContents.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  void win.loadURL(GAME);
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'Game',
      submenu: [
        { label: 'Reload and Get Latest Version', accelerator: 'CmdOrCtrl+R', click: () => { if (win) win.webContents.reload(); else openWindow(); } },
        { type: 'separator' },
        { label: 'Show Saves in Finder', click: () => { saves.flush(); void shell.openPath(savesDir); } },
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    { role: 'windowMenu' },
  ]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => saves?.flush());

  void app.whenReady().then(() => {
    try {
      saves = new SaveStore(savesDir, { onError: saveFailed });
      saves.readAll();
      saves.backupAll();
    } catch (e) {
      // Starting without the saves could lead to them being replaced, so stop here instead.
      dialog.showErrorBox('Your saves could not be opened', `${e.message}\n\nNothing has been changed. The saves are in:\n${savesDir}`);
      app.exit(1);
      return;
    }
    ipcMain.on('saves:read', (e) => { e.returnValue = saves.readAll(); });
    ipcMain.on('saves:set', (_e, k, v) => saves.set(String(k), String(v)));
    ipcMain.on('saves:remove', (_e, k) => saves.remove(String(k)));

    protocol.handle('cricket', async (req) => {
      if (req.url !== GAME) return new Response('Not found', { status: 404 });
      const page = await loadGame({
        url: LIVE_URL, cacheFile: path.join(dataDir, 'Game', 'latest.html'), bundledFile: path.join(__dirname, 'assets', 'game.html'),
        fetch: (u, o) => net.fetch(u, o),
      });
      console.log(`Game loaded: ${page.from}`);
      return new Response(page.html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    });
    buildMenu();
    openWindow();
  });
}
