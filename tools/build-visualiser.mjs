// Bundles each page + the engine into one self-contained HTML file in dist/.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
// The background-match worker is bundled first and inlined into the game as a string.
const worker = await build({ entryPoints: ['visualiser/simworker.ts'], bundle: true, format: 'iife', target: 'es2020', write: false });
const define = { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text) };

const PAGES = [
  ['visualiser/main.ts', 'visualiser/index.html', 'dist/delivery-lab.html'],
  ['visualiser/app.ts', 'visualiser/app.html', 'dist/cricket-manager.html'],
];
for (const [entry, page, dest] of PAGES) {
  const out = await build({ entryPoints: [entry], bundle: true, format: 'iife', target: 'es2020', write: false, minify: true, define });
  const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = readFileSync(page, 'utf8').replace('<script>/*__ENGINE__*/</script>', () => `<script>\n{\n${js}\n}\n</script>`);
  writeFileSync(dest, html);
  console.log(`${dest} (${(html.length / 1024).toFixed(0)} KB)`);
}
