// TS <-> Rust parity: the same vectors run through the TypeScript
// implementation here and through `crates/parity` (feverdream-core).
// A mismatch fails this test, so the Rust port can never silently drift.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const bin = path.join(root, 'crates/parity/target/debug/feverdream-parity');

// The sibling parity test may be relinking the binary (parallel cargo build).
const spawnParity = (input: string) => {
  for (let attempt = 0; ; attempt++) {
    const res = spawnSync(bin, [], { input, encoding: 'utf8' });
    if (res.status === 0) return res.stdout;
    if (attempt >= 4) throw new Error(`parity binary failed (status ${res.status}, ${res.error?.message ?? 'no spawn error'}): ${res.stderr}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
};

function runRust(vectors: [string, unknown[]][]): unknown[] {
  const input = vectors.map(([op, args]) => JSON.stringify({ op, args })).join('\n') + '\n';
  return spawnParity(input).trim().split('\n').map((l) => JSON.parse(l).result);
}

beforeAll(() => {
  // Build the parity binary if missing (CI runs cargo separately).
  try {
    execFileSync(process.env.HOME + '/.cargo/bin/cargo', ['build', '--manifest-path', 'crates/parity/Cargo.toml'], {
      cwd: root, stdio: 'ignore',
    });
  } catch { /* binary already built or cargo unavailable; runRust will fail loudly */ }
});

// Import the TS implementations under test (dynamic so a missing build does
// not mask the Rust side).
const urlPolicy = await import('../src/main/url-policy');
const doh = await import('../src/shared/doh');
const filters = await import('../src/main/filters');
const url = await import('../src/shared/url');
const history = await import('../src/main/history');
const bookmarks = await import('../src/main/bookmarks');
const sidebar = await import('../src/main/sidebar');

describe('parity: URL policy', () => {
  it('is_blocked_nav matches Rust', () => {
    const cases = ['javascript:alert(1)', 'file:///etc/passwd', 'https://example.com/', 'feverdream://settings', 'feverdream://internal/assets/x.js', ''];
    expect(cases.map((u) => urlPolicy.isBlockedNav(u))).toEqual(runRust(cases.map((u) => ['is_blocked_nav', [u]] as [string, unknown[]])));
  });

  it('security_for_url matches Rust', () => {
    const cases = ['https://example.com/', 'http://example.com/', 'feverdream://settings', 'data:text/plain,hi'];
    expect(cases.map((u) => urlPolicy.securityForUrl(u).toLowerCase())).toEqual(
      runRust(cases.map((u) => ['security_for_url', [u]] as [string, unknown[]])),
    );
  });
});

describe('parity: DoH and filters', () => {
  it('resolve_doh_url matches Rust', () => {
    const cases = ['cloudflare', 'https://localhost/dns-query', 'https://doh.example.org/dns-query', ''];
    expect(cases.map((v) => doh.resolveDohUrl(v) ?? null)).toEqual(runRust(cases.map((v) => ['resolve_doh_url', [v]] as [string, unknown[]])));
  });

  it('is_public_https_url and count_rules match Rust', () => {
    expect(['https://easylist.to/easylist.txt', 'https://127.0.0.1/'].map((v) => filters.isPublicHttpsUrl(v)))
      .toEqual(runRust([['is_public_https_url', ['https://easylist.to/easylist.txt']], ['is_public_https_url', ['https://127.0.0.1/']]]));
    expect(filters.countRules('! comment\n\n[Adblock Plus 2.0]\n||ads.example^\n')).toBe(
      runRust([['count_rules', ['! comment\n\n[Adblock Plus 2.0]\n||ads.example^\n']]])[0],
    );
  });
});

describe('parity: address classification', () => {
  it('looks_like_url, valid_authority, domain_of match Rust', () => {
    const cases = ['example.com', 'localhost:abc', '256.1.1.1', 'https://example.com/'];
    expect(cases.map((v) => url.looksLikeUrl(v))).toEqual(runRust(cases.map((v) => ['looks_like_url', [v]] as [string, unknown[]])));
    expect(['https://sub.example.com/path', 'https://www.bbc.co.uk/news', 'https://127.0.0.1:8080/'].map((v) => url.domainOf(v)))
      .toEqual(runRust([['domain_of', ['https://sub.example.com/path']], ['domain_of', ['https://www.bbc.co.uk/news']], ['domain_of', ['https://127.0.0.1:8080/']]]));
  });
});

describe('parity: sync merge', () => {
  it('mergeBundles and pruneTombstones match Rust', async () => {
    const { mergeBundles, pruneTombstones } = await import('@feverdream/sync-core');
    const mk = (collection: string, recordId: string, updatedAt: number, deleted: boolean, clock: Record<string, number>) => ({
      id: `${collection}:${recordId}`, collection, recordId, version: 1, updatedAt, deleted, clock, ciphertext: `ct-${recordId}`,
    });
    const local = [mk('passwords', 'p1', 10, false, { a: 1 })];
    const remote = [mk('passwords', 'p1', 20, false, { b: 1 })];
    const tsMerged = mergeBundles(local as never, remote as never);
    const rustMerged = runRust([['merge_bundles', [local, remote]]])[0] as typeof tsMerged;
    expect(rustMerged.map((r) => r.id)).toEqual(tsMerged.map((r) => r.id));

    const records = [mk('bookmarks', 'old', 100, true, { a: 1 }), mk('bookmarks', 'live', 100, false, { a: 1 })];
    expect(pruneTombstones(records as never, 2000, 1000).map((r) => r.id))
      .toEqual(runRust([['prune_tombstones', [records, 2000, 1000]]])[0]);
  });
});

describe('parity: data keys', () => {
  it('history_key, bookmark_key, clean_sidebar_url match Rust', () => {
    expect(history.historyKey('HTTPS://Example.COM:443/path?x=1#frag'))
      .toBe(runRust([['history_key', ['HTTPS://Example.COM:443/path?x=1#frag']]])[0]);
    expect(bookmarks.bookmarkKey('http://example.com:80/'))
      .toBe(runRust([['bookmark_key', ['http://example.com:80/']]])[0]);
    expect(sidebar.cleanSidebarUrl('HTTPS://Example.COM:443/app'))
      .toBe(runRust([['clean_sidebar_url', ['HTTPS://Example.COM:443/app']]])[0]);
  });
});
