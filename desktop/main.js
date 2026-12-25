/* FACTS Windows tətbiqi: canlı sayta bağlanır, yeniləmələr saytdan gəlir */
const { app, BrowserWindow, shell, Menu, session, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const URL = 'https://ademahmedov.github.io/simplepos/app/';
const HOST = 'ademahmedov.github.io';
let esas = null;

const daxili = u => { try { const x = new URL(u); return (x.protocol === 'https:' && x.host === HOST) || x.protocol === 'blob:' || x.protocol === 'data:' || u === 'about:blank' || u === ''; } catch (_) { return u === '' || u === 'about:blank'; } };

function pencere(opts = {}) {
  const w = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600, show: false,
    title: 'FACTS', backgroundColor: '#ffffff', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, plugins: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') },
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

/* internetsiz satışlar: göndərilməmiş satışların ehtiyat nüsxəsi Sənədlər\FACTS\satis-novbesi.json faylında saxlanır
   (proqram məlumatları silinsə belə satışlar itməsin). Yalnız FACTS saytı oxuyub yaza bilər. */
const NOVBE = () => path.join(app.getPath('documents'), 'FACTS', 'satis-novbesi.json');
const bizim = e => { try { return new URL(e.senderFrame.url).host === HOST; } catch (_) { return false; } };
let yazNovbe = Promise.resolve();
ipcMain.handle('novbe-yaz', (e, s) => {
  if (!bizim(e) || typeof s !== 'string' || s.length > 50e6) return false;
  try { JSON.parse(s); } catch (_) { return false; }
  const f = NOVBE();
  yazNovbe = yazNovbe.catch(() => {}).then(async () => {
    await fs.promises.mkdir(path.dirname(f), { recursive: true });
    await fs.promises.writeFile(f + '.tmp', s, 'utf8');
    await fs.promises.rename(f + '.tmp', f);
  });
  return yazNovbe.then(() => true, () => false);
});
ipcMain.handle('novbe-oxu', async e => { if (!bizim(e)) return ''; try { return await fs.promises.readFile(NOVBE(), 'utf8'); } catch (_) { return ''; } });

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
