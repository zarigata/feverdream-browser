// Seeded TS <-> Rust parity for DoH resolution: the same generated inputs
// through resolveDohUrl (TS) and feverdream-parity (Rust) must agree.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDohUrl, DOH_PROVIDERS } from '../src/shared/doh';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const bin = path.join(root, 'crates/parity/target/debug/feverdream-parity');

beforeAll(() => {
  try {
    execFileSync(process.env.HOME + '/.cargo/bin/cargo', ['build', '--manifest-path', 'crates/parity/Cargo.toml'], { cwd: root, stdio: 'ignore' });
  } catch { /* runRust fails loudly if the binary is missing */ }
});

// The sibling parity test may be relinking the binary (parallel cargo build).
const spawnParity = (input: string) => {
  for (let attempt = 0; ; attempt++) {
    const res = spawnSync(bin, [], { input, encoding: 'utf8' });
    if (res.status === 0) return res.stdout;
    if (attempt >= 4) throw new Error(`parity binary failed (status ${res.status}, ${res.error?.message ?? 'no spawn error'}): ${res.stderr}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
};

const rust = (inputs: string[]) => {
  return spawnParity(inputs.map((s) => JSON.stringify({ op: 'resolve_doh_url', args: [s] })).join('\n') + '\n').trim().split('\n').map((l) => JSON.parse(l).result as string | null);
};

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('parity: resolve_doh_url (seeded)', () => {
  it('every built-in provider id resolves identically', () => {
    const ids = DOH_PROVIDERS.map((p) => p.id);
    expect(ids.length).toBe(8);
    expect(rust(ids)).toEqual(ids.map((i) => resolveDohUrl(i)));
  });

  it('trailing, Unicode and full-width dot spellings of private hosts are refused by both', () => {
    // Variation 105: the URL parser maps "。", "．" and full-width letters to ASCII first.
    const inputs = ['localhost.', 'localhost..', 'ｌｏｃａｌｈｏｓｔ', 'ⓛocalhost。', 'nas.local．', 'foo.localhost｡', 'u:p@localhost.:8443'].map((h) => `https://${h}/dns-query`);
    expect(inputs.map((s) => resolveDohUrl(s))).toEqual(inputs.map(() => null));
    expect(rust(inputs)).toEqual(inputs.map(() => null));
    expect(rust(['https://example.local.com./q'])).toEqual([resolveDohUrl('https://example.local.com./q')]);
    expect(resolveDohUrl('https://example.local.com./q')).not.toBeNull();
  });

  for (const seed of [13, 1313, 131313, 105]) {
    it(`seed ${seed}: 1500 generated provider strings agree`, () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      const schemes = ['https://', 'http://', 'HTTPS://', 'ftp://', '', 'https:/'];
      const hosts = ['dns.example.org', 'localhost', '127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.5.4', '172.32.0.1', '169.254.1.1', '[::1]', '[fd00::1]', '[2606:4700::1111]', 'router.local', 'x.internal', '0.0.0.0', '100.64.0.1', 'dns.example.org.', 'ДНС.рф', 'user:pw@dns.example.org', 'localhost.', 'router.local..', 'ｌｏｃａｌｈｏｓｔ', 'nas.local。', 'example.local.com'];
      const ports = ['', ':443', ':8443', ':0', ':99999', ':abc'];
      const paths = ['/dns-query', '', '/p0?x=1', '/#frag', '/a b'];
      const inputs: string[] = [];
      for (let i = 0; i < 1500; i++) {
        const k = r();
        if (k < 0.15) inputs.push(pick(DOH_PROVIDERS.map((p) => p.id)) + pick(['', ' ', 'X', '\n']));
        else if (k < 0.2) inputs.push(pick(['', ' ', 'CLOUDFLARE', 'quad9 ', 'mullvad', '\u0000']));
        else inputs.push(`${pick(['', ' '])}${pick(schemes)}${pick(hosts)}${pick(ports)}${pick(paths)}`);
      }
      const ts = inputs.map((s) => resolveDohUrl(s));
      const rs = rust(inputs);
      const diffs = inputs.flatMap((s, i) => (ts[i] === rs[i] ? [] : [{ input: s, ts: ts[i], rust: rs[i] }]));
      expect(diffs.slice(0, 10)).toEqual([]);
      // Non-vacuous: both accepting and rejecting branches were exercised.
      expect(ts.filter((x) => x !== null).length).toBeGreaterThan(50);
      expect(ts.filter((x) => x === null).length).toBeGreaterThan(50);
    });
  }
});
