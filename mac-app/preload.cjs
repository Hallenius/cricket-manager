// Swaps the page's localStorage for one backed by files, before any of the game's own code runs.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.executeInMainWorld({
  func: (initial, set, remove) => {
    const data = new Map(Object.entries(initial));
    const storage = {
      get length() { return data.size; },
      key: (i) => [...data.keys()][i] ?? null,
      getItem: (k) => data.get(String(k)) ?? null,
      setItem: (k, v) => { data.set(String(k), String(v)); set(String(k), String(v)); },
      removeItem: (k) => { if (data.delete(String(k))) remove(String(k)); },
      clear: () => { for (const k of [...data.keys()]) storage.removeItem(k); },
    };
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: false, writable: false });
  },
  args: [
    ipcRenderer.sendSync('saves:read'),
    (k, v) => ipcRenderer.send('saves:set', k, v),
    (k) => ipcRenderer.send('saves:remove', k),
  ],
});
