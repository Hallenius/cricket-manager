// Which copy of the game to show: the live page, else the last one that loaded, else the one shipped in the app.
const fs = require('node:fs');
const path = require('node:path');

/** A Wi-Fi sign-in page or a cut-off download must never replace the game. */
const isGame = (html) => html.includes('<title>Cricket Manager</title>') && html.trimEnd().endsWith('</html>');

/**
 * @param {{ url: string, cacheFile: string, bundledFile: string, fetch: typeof fetch, timeout?: number }} o
 * @returns {Promise<{ html: string, from: 'live' | 'cache' | 'bundled' }>}
 */
async function loadGame({ url, cacheFile, bundledFile, fetch, timeout = 8000 }) {
  try {
    const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(timeout) });
    const html = await r.text();
    if (!r.ok || !isGame(html)) throw new Error(`Not the game page (HTTP ${r.status})`);
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(`${cacheFile}.tmp`, html);
      fs.renameSync(`${cacheFile}.tmp`, cacheFile);
    } catch { /* the offline copy is a bonus: play on without it */ }
    return { html, from: 'live' };
  } catch { /* offline, slow or not the game */ }
  try {
    const html = fs.readFileSync(cacheFile, 'utf8');
    if (isGame(html)) return { html, from: 'cache' };
  } catch { /* never been online */ }
  return { html: fs.readFileSync(bundledFile, 'utf8'), from: 'bundled' };
}

module.exports = { loadGame, isGame };
