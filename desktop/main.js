/* FACTS Windows tətbiqi: canlı sayta bağlanır, yeniləmələr saytdan gəlir */
const { app, BrowserWindow, shell, Menu, session } = require('electron');
const path = require('path');

const URL = 'https://ademahmedov.github.io/simplepos/app/';
const HOST = 'ademahmedov.github.io';
let esas = null;

const daxili = u => { try { const x = new URL(u); return (x.protocol === 'https:' && x.host === HOST) || x.protocol === 'blob:' || x.protocol === 'data:' || u === 'about:blank' || u === ''; } catch (_) { return u === '' || u === 'about:blank'; } };

function pencere(opts = {}) {
  const w = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600, show: false,
    title: 'FACTS', backgroundColor: '#ffffff', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, plugins: true, spellcheck: false },
    ...opts
  });
  w.once('ready-to-show', () => w.show());
  w.webContents.on('did-create-window', y => baglantilar(y));
  baglantilar(w);
  return w;
}

const xaric = u => { try { if (/^(https?|mailto|tel):$/.test(new URL(u).protocol)) shell.openExternal(u); } catch (_) {} };

function baglantilar(w) {
  w.webContents.on('will-navigate', (e, url) => { if (!daxili(url)) { e.preventDefault(); xaric(url); } });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (daxili(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 800, autoHideMenuBar: true } };
    xaric(url); return { action: 'deny' };
  });
  w.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F5' || (i.control && i.key.toLowerCase() === 'r')) { w.webContents.reload(); e.preventDefault(); }
    if (i.alt && i.key === 'ArrowLeft' && w.webContents.navigationHistory.canGoBack()) w.webContents.navigationHistory.goBack();
    if (i.control && (i.key === '+' || i.key === '=')) w.webContents.setZoomLevel(w.webContents.getZoomLevel() + 0.5);
    if (i.control && i.key === '-') w.webContents.setZoomLevel(w.webContents.getZoomLevel() - 0.5);
    if (i.control && i.key === '0') w.webContents.setZoomLevel(0);
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (esas) { if (esas.isMinimized()) esas.restore(); esas.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const ses = session.defaultSession;
    ses.setUserAgent(ses.getUserAgent().replace(/\s?Electron\/\S+/, '').replace(/\s?facts-desktop\/\S+/i, '') + ' FACTSApp/1 FACTSWindows/1');
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(['clipboard-sanitized-write', 'clipboard-read', 'notifications', 'fullscreen'].includes(perm)));
    esas = pencere();
    esas.loadURL(URL);
    esas.on('closed', () => { esas = null; });
  });
  app.on('window-all-closed', () => app.quit());
}
