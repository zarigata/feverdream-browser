// Loader for the compiled adblock-rust N-API addon. Returns null when the
// addon has not been built for this platform (desktop app falls back to the
// Ghostery JS engine).
const path = require('node:path');
const fs = require('node:fs');

function load() {
  const candidates = [];
  const addonFile = 'adblock.node';
  candidates.push(path.join(__dirname, addonFile));
  const local = path.join(__dirname, 'index.node');
  candidates.push(local);
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        // eslint-disable-next-line global-require, import/no-dynamic-require
        return require(c);
      } catch (err) {
        console.warn('[feverdream/adblock-native] failed to load', c, err.message);
      }
    }
  }
  return null;
}

module.exports = load();
