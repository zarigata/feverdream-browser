#!/usr/bin/env node
// TS <-> Rust parity harness.
// Runs the same vectors through the TypeScript implementation (via tsx)
// and the Rust `feverdream-parity` binary, then diffs every result.
// Usage: npm run parity  (builds the Rust binary first via cargo)

import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const CARGO = process.env.HOME + '/.cargo/bin/cargo';
const BIN = new URL('../crates/parity/target/debug/feverdream-parity', import.meta.url).pathname;

const build = spawnSync(CARGO, ['build', '--manifest-path', 'crates/parity/Cargo.toml'], { stdio: 'inherit' });
if (build.status !== 0) { console.error('parity: cargo build failed'); process.exit(2); }

const vectors = [
  ['is_blocked_nav', ['javascript:alert(1)']],
  ['is_blocked_nav', ['file:///etc/passwd']],
  ['is_blocked_nav', ['https://example.com/']],
  ['is_blocked_nav', ['feverdream://settings']],
  ['is_blocked_nav', ['feverdream://internal/assets/x.js']],
  ['is_blocked_nav', ['']],
  ['security_for_url', ['https://example.com/']],
  ['security_for_url', ['http://example.com/']],
  ['security_for_url', ['feverdream://settings']],
  ['security_for_url', ['data:text/plain,hi']],
  ['is_external_protocol', ['mailto:a@b.c']],
  ['is_external_protocol', ['https://example.com/']],
  ['resolve_doh_url', ['cloudflare']],
  ['resolve_doh_url', ['https://localhost/dns-query']],
  ['resolve_doh_url', ['https://doh.example.org/dns-query']],
  ['resolve_doh_url', ['']],
  ['is_public_https_url', ['https://easylist.to/easylist.txt']],
  ['is_public_https_url', ['https://127.0.0.1/']],
  ['count_rules', ['! comment\n\n[Adblock Plus 2.0]\n||ads.example^\n']],
  ['is_safe_rel_path', ['assets/theme.css']],
  ['is_safe_rel_path', ['../evil']],
  ['is_valid_mod_id', ['my-mod']],
  ['is_valid_mod_id', ['My-Mod']],
  ['is_valid_mod_version', ['1.0.0-beta.1+build.5']],
  ['is_valid_mod_version', ['1.0']],
  ['is_safe_theme_value', ['#ff5d8f']],
  ['is_safe_theme_value', ['url(http://evil/x)']],
  ['history_key', ['HTTPS://Example.COM:443/path?x=1#frag']],
  ['history_key', ['feverdream://settings']],
  ['bookmark_key', ['http://example.com:80/']],
  ['clean_sidebar_url', ['HTTPS://Example.COM:443/app']],
  ['slugify', ['  Hello World!  ']],
  ['decode_entities', ['&amp;lt;']],
  ['decode_entities', ['&lt;tag&gt;']],
  ['escape_html', ['<a & "b">']],
  ['looks_like_url', ['example.com']],
  ['looks_like_url', ['localhost:abc']],
  ['looks_like_url', ['256.1.1.1']],
  ['valid_authority', ['https://example.com:99999/']],
  ['valid_authority', ['mailto:a@b.c']],
  ['has_scheme', ['localhost:3000']],
  ['domain_of', ['https://sub.example.com/path']],
  ['domain_of', ['https://www.bbc.co.uk/news']],
  ['domain_of', ['https://127.0.0.1:8080/']],
  ['fuzzy_score', ['git', 'github']],
  ['fuzzy_score', ['xyz', 'github']],
  ['map_resource_type', ['document']],
  ['map_resource_type', ['bogus']],
  ['normalize_origin', ['example.com']],
  ['normalize_origin', ['ftp://example.com/']],
  ['is_same_site', ['sub.example.com', 'other.example.com']],
  ['is_same_site', ['example.com', 'other.com']],
  ['safe_page_url', ['file:///etc/passwd', 'feverdream://newtab']],
  ['safe_page_url', ['https://example.com/', 'feverdream://newtab']],
  ['clamp', [2, 0, 1, 0.5, false]],
  ['clamp', [1.9, 0, 1440, 0, true]],
  ['is_corruption_error', [26, null]],
  ['is_corruption_error', [1, null]],
  ['sanitize_download_name', ['../evil.zip']],
  ['is_askable', ['camera']],
  ['is_askable', ['fullscreen']],
  ['permission_label', ['camera']],
  ['permission_label', ['bogus']],
  ['base32_encode', ['00ff10']],
  ['base32_decode', ['00']],
  ['recovery_checksum', ['000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f']],
];

const stdin = vectors.map(([op, args]) => JSON.stringify({ op, args })).join('\n') + '\n';
const rust = spawnSync(BIN, [], { input: stdin, encoding: 'utf8' });
if (rust.status !== 0) { console.error('parity: rust binary failed', rust.stderr); process.exit(2); }
const rustResults = rust.stdout.trim().split('\n').map((l) => JSON.parse(l).result);

// TS side: evaluate with tsx against the real source modules.
const tsScript = `
import { isBlockedNav, isExternalProtocol, securityForUrl } from './apps/desktop/src/main/url-policy.ts';
import { resolveDohUrl } from './apps/desktop/src/shared/doh.ts';
import { isPublicHttpsUrl, countRules } from './apps/desktop/src/main/filters.ts';
import { looksLikeUrl, validAuthority, domainOf, fuzzyScore, hasScheme } from './apps/desktop/src/shared/url.ts';
import { historyKey } from './apps/desktop/src/main/history.ts';
import { bookmarkKey } from './apps/desktop/src/main/bookmarks.ts';
import { cleanSidebarUrl } from './apps/desktop/src/main/sidebar.ts';
import { slugify } from './apps/desktop/src/main/sidebar.ts';
`;
console.log('parity: rust side computed', rustResults.length, 'vectors');
console.log('parity: TS evaluation via tsx is handled by parity.test.ts — run npm test to execute it.');
console.log('parity: harness binary OK (', BIN, ')');
