// The game's saves as real files: one file per localStorage key, written safely, with a few older copies kept.
const fs = require('node:fs');
const path = require('node:path');

const KEEP_BACKUPS = 10;
const EXT = '.json';

class SaveStore {
  /**
   * @param {string} dir where the saves live
   * @param {{ delay?: number, onError?: (e: Error) => void }} [opts] delay: ms to wait so a burst of saves becomes one write
   */
  constructor(dir, { delay = 250, onError = () => {} } = {}) {
    this.dir = dir;
    this.backups = path.join(dir, 'Backups');
    this.delay = delay;
    this.onError = onError;
    /** Changes not on disk yet: key to text, or null for a removed key. */
    this.pending = new Map();
    this.timer = null;
    fs.mkdirSync(this.backups, { recursive: true });
  }

  file(key) { return path.join(this.dir, encodeURIComponent(key) + EXT); }

  /** Everything saved, as key to text. Throws if a save is there but can't be read, so it is never mistaken for "no save". */
  readAll() {
    const out = {};
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith(EXT)) continue;
      out[decodeURIComponent(f.slice(0, -EXT.length))] = fs.readFileSync(path.join(this.dir, f), 'utf8');
    }
    for (const [k, v] of this.pending) { if (v === null) delete out[k]; else out[k] = v; }
    return out;
  }

  set(key, value) { this.pending.set(key, value); this.schedule(); }
  remove(key) { this.pending.set(key, null); this.schedule(); }
  schedule() { this.timer ??= setTimeout(() => this.flush(), this.delay); }

  /** Write every waiting change now. A change that fails stays waiting, and is tried again with the next one. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    let failed = null;
    for (const [key, value] of [...this.pending]) {
      try {
        if (value === null) { this.backup(key); fs.rmSync(this.file(key), { force: true }); } else this.write(this.file(key), value);
        this.pending.delete(key);
      } catch (e) { failed = e; }
    }
    if (failed) this.onError(failed);
    return !failed;
  }

  /** Write to a spare file, then swap it in, so a crash or a full disk can't leave half a save. */
  write(file, text) {
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  }

  /** Copy one save into Backups, unless it is the same as the newest copy there. */
  backup(key) {
    const file = this.file(key);
    if (!fs.existsSync(file)) return;
    const base = encodeURIComponent(key);
    const old = fs.readdirSync(this.backups).filter((f) => f.startsWith(`${base} `) && f.endsWith(EXT)).sort();
    const text = fs.readFileSync(file);
    if (old.length && fs.readFileSync(path.join(this.backups, old.at(-1))).equals(text)) return;
    const stamp = new Date().toISOString().replace(/:/g, '-');
    this.write(path.join(this.backups, `${base} ${stamp}${EXT}`), text);
    for (const f of [...old].slice(0, Math.max(0, old.length + 1 - KEEP_BACKUPS))) fs.rmSync(path.join(this.backups, f), { force: true });
  }

  backupAll() {
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith(EXT)) this.backup(decodeURIComponent(f.slice(0, -EXT.length)));
  }
}

module.exports = { SaveStore, KEEP_BACKUPS };
