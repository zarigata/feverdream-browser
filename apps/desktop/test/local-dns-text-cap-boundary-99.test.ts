import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capLocalDnsText, parseLocalDnsRules, MAX_LOCAL_DNS_TEXT as MAX } from '../src/shared/local-dns';
import { SettingsServiceImpl } from '../src/main/settings';

// Oracle: only lines that fit entirely inside the first MAX characters count; a line
// crossing the cap is ignored whole (never shortened into a different hostname).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const LAST = '10.0.0.1 nas.lan';
function textEndingAt(endAt: number, sep = '\n'): string {
  const fillerLen = endAt - LAST.length - sep.length;
  return ('# ' + 'x'.repeat(fillerLen)).slice(0, fillerLen) + sep + LAST;
}
function storedAfterRestart(text: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dns99-'));
  dirs.push(dir);
  new SettingsServiceImpl(path.join(dir, 's.json')).set({ localDnsRules: text });
  return new SettingsServiceImpl(path.join(dir, 's.json')).get().localDnsRules;
}
const pairs = (text: string) => parseLocalDnsRules(text).rules.map((r) => [r.host, r.target]);

describe('local DNS text cap: last line ends at MAX-1 / MAX / MAX+1 / MAX+3 (variation 99)', () => {
  for (const [endAt, sep] of [[MAX - 1, '\n'], [MAX, '\n'], [MAX, '\r\n'], [MAX + 1, '\n'], [MAX + 3, '\n'], [MAX + 1, '\r\n']] as const) {
    const fits = endAt <= MAX;
    it(`ends at MAX${endAt - MAX >= 0 ? '+' : ''}${endAt - MAX} (${JSON.stringify(sep)}): ${fits ? 'kept' : 'dropped whole'}`, () => {
      const text = textEndingAt(endAt, sep);
      const want = fits ? [['nas.lan', '10.0.0.1']] : [];
      expect(pairs(text)).toEqual(want);
      const stored = storedAfterRestart(text);
      expect(stored.length).toBeLessThanOrEqual(MAX);
      expect(pairs(stored)).toEqual(want);
      if (!fits) {
        expect(parseLocalDnsRules(text).errors.at(-1)?.reason).toMatch(/text limit \(200000 characters\) reached/);
        expect(stored.endsWith('\n')).toBe(true);
      }
    });
  }

  it('newline exactly at the cut keeps every complete line', () => {
    const text = textEndingAt(MAX) + '\n10.0.0.2 later.lan';
    expect(capLocalDnsText(text)).toBe(textEndingAt(MAX));
    expect(pairs(text)).toEqual([['nas.lan', '10.0.0.1']]);
  });

  it('never stores a lone surrogate and never a partial line', () => {
    for (const text of ['x'.repeat(MAX - 1) + '😀', `10.0.0.1 a.lan\n# ${'é😀'.repeat(MAX)}`]) {
      const stored = storedAfterRestart(text);
      expect(stored).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(text.startsWith(stored)).toBe(true);
      expect(stored === '' || stored.endsWith('\n')).toBe(true);
    }
  });
});
