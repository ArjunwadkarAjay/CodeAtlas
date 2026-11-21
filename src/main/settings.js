'use strict';
/* Persistent user settings (JSON in Electron's userData directory). */
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  astIndexPath: '',      // explicit ast-index binary; empty = bundled / PATH
  testCommand: '',       // override, e.g. "npm test -- {files}"; empty = auto-detect
  editorCommand: 'code', // used as: <editor> -g file:line
  impactDepth: 3,
  workspaceMode: 'auto', // auto | single | multi (index sub-projects separately and link them)
  theme: 'light',
  recentRepos: [],
};

class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = Object.assign({}, DEFAULTS);
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch (_) { /* first run */ }
  }
  get() { return Object.assign({}, this.data); }
  set(patch) {
    const allowed = Object.keys(DEFAULTS);
    for (const k of Object.keys(patch || {})) if (allowed.includes(k)) this.data[k] = patch[k];
    this.save();
    return this.get();
  }
  addRecent(repo) {
    this.data.recentRepos = [repo, ...this.data.recentRepos.filter((r) => r !== repo)].slice(0, 10);
    this.save();
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (_) { /* read-only profile */ }
  }
}

module.exports = { Settings, DEFAULTS };
