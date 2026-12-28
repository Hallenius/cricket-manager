// Builds the game, puts a copy in the app for offline first launches, and makes out/Cricket Manager-darwin-arm64/Cricket Manager.app.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(here, '..');
execFileSync(process.execPath, ['tools/build-visualiser.mjs'], { cwd: root, stdio: 'inherit' });
copyFileSync(path.join(root, 'dist/cricket-manager.html'), path.join(here, 'assets/game.html'));

const [out] = await packager({
  dir: here, out: path.join(here, 'out'), overwrite: true, platform: 'darwin', arch: process.env.CM_ARCH || 'arm64',
  name: 'Cricket Manager', appBundleId: 'io.github.hallenius.cricket-manager', appCategoryType: 'public.app-category.sports-games',
  icon: path.join(here, 'assets/icon.icns'), asar: true, ignore: [/^\/(out|tests|tools|node_modules)($|\/)/, /icon\.svg$/, /README\.md$/],
});
const bundle = path.join(out, 'Cricket Manager.app');
// An ad-hoc signature: free, and enough for an app you build for yourself. Apple silicon won't run an app without one.
if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
else if (process.env.RCODESIGN) execFileSync(process.env.RCODESIGN, ['sign', bundle], { stdio: 'inherit' });
else console.warn('Not signed: build on a Mac, or set RCODESIGN to an rcodesign program.');
console.log(bundle);
