// Loads the built .node addon for this platform, or null when not built.
// The desktop app uses the TS fallback in that case.
const fs = require('node:fs');
const path = require('node:path');

function load() {
  const candidates = fs.readdirSync(__dirname).filter((f) => f.endsWith('.node') && !f.startsWith('._'));
  if (!candidates.length) return null;
  try {
    return require(path.join(__dirname, candidates[0]));
  } catch {
    return null;
  }
}

module.exports = load();
