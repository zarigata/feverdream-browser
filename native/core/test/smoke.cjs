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

// Crypto: seal/open round-trip, tamper rejection, Argon2id determinism.
const key = '42'.repeat(32), nonce = '0102030405060708090a0b0c';
const env = core.sealString(key, 'hello vault', 'fd/v1:test', nonce);
assert.strictEqual(env.startsWith('FD1.'), true);
assert.strictEqual(core.openString(key, env, 'fd/v1:test'), 'hello vault');
assert.throws(() => core.openString(key, env, 'wrong-aad'));
const mk = core.deriveMasterKey('correct horse battery staple', 'argon2id', 8192, 1, 1, 32, 'QUJDREVGR0g=');
assert.strictEqual(mk.length, 64);
assert.strictEqual(core.deriveMasterKey('correct horse battery staple', 'argon2id', 8192, 1, 1, 32, 'QUJDREVGR0g='), mk);
assert.notStrictEqual(core.deriveKek(mk, 'vault-a'), core.deriveKek(mk, 'vault-b'));
assert.strictEqual(core.deriveAuthProof(mk, 'vault-a').length, 64);
// unwrapVek round-trip against a sealString envelope built on the derived KEK.
const kek = core.deriveKek(mk, 'vault-a');
const envJson = JSON.stringify({ v: 1, alg: 'A256GCM', iv: 'AQIDBAUGBwgJCgsM', ct: '', tag: '' });
assert.throws(() => core.unwrapVek(envJson, mk, 'vault-a')); // empty ct must fail
const sealed = core.sealString(kek, 'not-binary', 'fd/v1/wrap:v1:vault-a', nonce);
const [_, iv, ct, tag] = sealed.split('.');
assert.throws(() => core.unwrapVek(JSON.stringify({ v: 1, alg: 'A256GCM', iv, ct, tag }), mk, 'vault-a')); // length check

console.log('native/core: smoke ok');
