// Smoke test: the addon loads and its pure functions agree with the TS
// implementations. Run `npm run build` first.
const assert = require('node:assert');
const core = require('../index.cjs');

if (!core) {
  console.log('native/core: addon not built — smoke skipped');
  process.exit(0);
}

assert.strictEqual(core.isBlockedNav('javascript:alert(1)'), true);
assert.strictEqual(core.isBlockedNav('https://example.com/'), false);
assert.strictEqual(core.securityForUrl('https://example.com/'), 'secure');
assert.strictEqual(core.securityForUrl('http://example.com/'), 'insecure');
assert.strictEqual(core.looksLikeUrl('example.com'), true);
assert.strictEqual(core.looksLikeUrl('localhost:abc'), false);
assert.strictEqual(core.domainOf('https://www.bbc.co.uk/news'), 'bbc.co.uk');
assert.strictEqual(core.historyKey('HTTPS://Example.COM:443/path'), 'https://example.com/path');
assert.strictEqual(core.resolveDohUrl('cloudflare'), 'https://cloudflare-dns.com/dns-query');
assert.strictEqual(core.resolveDohUrl('https://localhost/dns-query'), null);
assert.strictEqual(core.sanitizeDownloadName('../evil.zip'), '_evil.zip');
assert.strictEqual(core.countRules('! c\n||ads.example^\n'), 1);

console.log('native/core: smoke ok');
