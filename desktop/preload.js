/* Sayta yalnız iki əməliyyat açılır: göndərilməmiş satışları fayla yazmaq və fayldan oxumaq */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('FACTSDesktop', {
  novbeYaz: s => ipcRenderer.invoke('novbe-yaz', String(s)),
  novbeOxu: () => ipcRenderer.invoke('novbe-oxu')
});
