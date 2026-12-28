const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SaveStore, KEEP_BACKUPS } = require('../saves.cjs');
const { loadGame } = require('../page.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cm-'));
const KEY = 'cricket-manager.season.v1';

test('a save survives closing and reopening', () => {
  const dir = tmp();
  const a = new SaveStore(dir);
  a.set(KEY, '{"n":1}'); a.set(KEY, '{"n":2}');
  assert.equal(a.readAll()[KEY], '{"n":2}', 'readable before it reaches the disk');
  assert.ok(a.flush());
  assert.equal(new SaveStore(dir).readAll()[KEY], '{"n":2}');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Backups', `${KEY}.json`]);
});

test('awkward key names stay inside the saves folder', () => {
  const dir = tmp();
  const a = new SaveStore(dir);
  a.set('../../x', 'v'); a.flush();
  assert.equal(new SaveStore(dir).readAll()['../../x'], 'v');
  assert.ok(!fs.existsSync(path.join(dir, '../../x.json')));
});

test('a failed write is reported, keeps the old save and is tried again', () => {
  const dir = tmp();
  let errors = 0;
  const a = new SaveStore(dir, { onError: () => errors++ });
  a.set(KEY, 'old'); a.flush();
  fs.mkdirSync(`${a.file(KEY)}.tmp`); // blocks the spare file
  a.set(KEY, 'new');
  assert.equal(a.flush(), false);
  assert.equal(errors, 1);
  assert.equal(fs.readFileSync(a.file(KEY), 'utf8'), 'old');
  fs.rmdirSync(`${a.file(KEY)}.tmp`);
  assert.ok(a.flush());
  assert.equal(fs.readFileSync(a.file(KEY), 'utf8'), 'new');
});

test('backups: no repeats, and only the newest few are kept', async () => {
  const a = new SaveStore(tmp());
  for (let i = 0; i < KEEP_BACKUPS + 3; i++) {
    a.set(KEY, `v${i}`); a.flush(); a.backupAll(); a.backupAll();
    await new Promise((r) => setTimeout(r, 3));
  }
  const files = fs.readdirSync(a.backups).sort();
  assert.equal(files.length, KEEP_BACKUPS);
  assert.equal(fs.readFileSync(path.join(a.backups, files.at(-1)), 'utf8'), `v${KEEP_BACKUPS + 2}`);
});

test('the page: live first, then the last good copy, then the one in the app', async () => {
  const dir = tmp();
  const game = (v) => `<html><title>Cricket Manager</title>${v}</html>\n`;
  const o = { url: 'x', cacheFile: path.join(dir, 'c/latest.html'), bundledFile: path.join(dir, 'b.html') };
  fs.writeFileSync(o.bundledFile, game('bundled'));
  const offline = async () => { throw new Error('offline'); };
  const serve = (body, status = 200) => async () => new Response(body, { status });
  assert.equal((await loadGame({ ...o, fetch: offline })).from, 'bundled');
  assert.deepEqual(await loadGame({ ...o, fetch: serve(game('one')) }), { html: game('one'), from: 'live' });
  for (const bad of [offline, serve('<html>Sign in to Wi-Fi</html>'), serve(game('one').slice(0, 45)), serve(game('two'), 500)]) {
    assert.deepEqual(await loadGame({ ...o, fetch: bad }), { html: game('one'), from: 'cache' });
  }
});
