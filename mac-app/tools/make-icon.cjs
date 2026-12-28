// Draws assets/icon.svg at every size a Mac icon needs and packs them into assets/icon.icns.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const assets = path.join(__dirname, '..', 'assets');
const SIZES = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

void app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(assets, 'icon.svg')).toString('base64');
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const chunks = [];
  for (const [type, size] of Object.entries(SIZES)) {
    const url = await w.webContents.executeJavaScript(`(async () => {
      const i = new Image(); i.src = 'data:image/svg+xml;base64,${svg}'; await i.decode();
      const c = document.createElement('canvas'); c.width = c.height = ${size};
      c.getContext('2d').drawImage(i, 0, 0, ${size}, ${size}); return c.toDataURL('image/png');
    })()`);
    const png = Buffer.from(url.split(',')[1], 'base64');
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1'); head.writeUInt32BE(png.length + 8, 4);
    chunks.push(head, png);
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1'); head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(assets, 'icon.icns'), Buffer.concat([head, body]));
  app.quit();
});
