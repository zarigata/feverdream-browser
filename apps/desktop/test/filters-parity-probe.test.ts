import { describe, it, expect } from 'vitest';
import { isPublicHttpsUrl, declaresOversize, countRules, MAX_LIST_BYTES } from '../src/main/filters';

const rust = require('../../../native/core/index.cjs') as {
  countRules: (t: string) => number;
  isPublicHttpsUrl: (v: string) => boolean;
  declaresOversize: (len: string | null) => boolean;
  sanitizeListId: (id: string) => string;
};

describe('filters parity: isPublicHttpsUrl boundary IPs', () => {
  it('agrees on 172.16/12 and 100.64/10 edges and other private ranges', () => {
    const hosts = [
      '172.15.0.1', '172.16.0.1', '172.31.255.254', '172.32.0.1',
      '100.63.0.1', '100.64.0.1', '100.127.255.254', '100.128.0.1',
      '127.0.0.1', '10.255.0.1', '192.168.0.1', '169.254.0.1', '0.0.0.0',
      'localhost', 'a.localhost', 'a.local', '1.1.1.1', '8.8.8.8', 'dns.example.com',
    ];
    for (const host of hosts) {
      const url = `https://${host}/list.txt`;
      expect(rust.isPublicHttpsUrl(url), url).toBe(isPublicHttpsUrl(url));
    }
  });

  it('rejects http, garbage, empty and bracketed IPv6 in both', () => {
    for (const bad of ['http://example.com/', 'garbage', '', '   ', 'https://[::1]/', 'https://[fe80::1]/', 'https://[::ffff:1.2.3.4]/']) {
      expect(isPublicHttpsUrl(bad), bad).toBe(false);
      expect(rust.isPublicHttpsUrl(bad), bad).toBe(false);
    }
    expect(isPublicHttpsUrl('  https://example.com/list.txt  ')).toBe(true);
    expect(rust.isPublicHttpsUrl('  https://example.com/list.txt  ')).toBe(true);
  });
});

describe('filters parity: declaresOversize at cap boundaries', () => {
  const CAP = MAX_LIST_BYTES; // 26214400
  const ts = (v: string | null) => declaresOversize({ get: () => v });

  it.each([
    [CAP - 1, false], [CAP, false], [CAP + 1, true],
    ['26214400.5', true], ['26214399.9', false],
  ])('length %s -> oversize %s in both', (len, expected) => {
    expect(ts(String(len))).toBe(expected);
    expect(rust.declaresOversize(String(len))).toBe(expected);
  });

  it('rejects non-numeric / non-finite / missing identically', () => {
    for (const bad of ['NaN', 'Infinity', '-Infinity', '', 'abc', '  ', null] as Array<string | null>) {
      expect(ts(bad), String(bad)).toBe(false);
      expect(rust.declaresOversize(bad), String(bad)).toBe(false);
    }
  });

  it('documented divergence candidate: hex and exponent notation', () => {
    // TS Number('0x1000000') parses hex; Rust f64 parse rejects hex.
    // Record whatever each does; assert only that neither crashes and
    // both agree on plain decimal (covered above).
    expect(typeof ts('0x1000000')).toBe('boolean');
    expect(typeof rust.declaresOversize('0x1000000')).toBe('boolean');
    expect(ts('1e8')).toBe(rust.declaresOversize('1e8'));
  });
});

describe('filters parity: countRules line endings and comment/metadata', () => {
  it('agrees on CRLF, CR, mixed and padded comment/metadata lines', () => {
    const cases = [
      '', '\n', '! comment\n', '[Adblock Plus 2.0]\n||ads^\n',
      '||a^\r\n||b^\r\n', '||a^\r||b^\r', '||a^\n\n||b^\n',
      '  ! indented comment\n  [ meta ]\n||rule^\n  \n', '||a^\n@@||b^\n',
    ];
    for (const text of cases) {
      expect(rust.countRules(text), JSON.stringify(text)).toBe(countRules(text));
    }
    expect(countRules('||a^\n||b^\n')).toBe(2);
    expect(countRules('[meta]\n! c\n')).toBe(0);
  });
});

describe('filters parity: sanitize_list_id', () => {
  it('agrees on path traversal and unsafe characters', () => {
    // TS uses /[^a-z0-9._-]/gi (case-insensitive, preserves case);
    // Rust keeps ASCII alphanumerics as-is. Same mapping for all inputs.
    for (const id of ['easy-list_1.0', '../evil', 'a/b c', 'UPPER-Case', 'café', 'a:b', '']) {
      expect(rust.sanitizeListId(id), id).toBe(id.replace(/[^a-z0-9._-]/gi, '_'));
    }
  });
});
