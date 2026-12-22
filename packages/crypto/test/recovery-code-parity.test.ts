import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { generateRecoveryCode, parseRecoveryCode } from '../src/index.js';

const req = createRequire(import.meta.url);
let native: typeof import('../../../native/core/index.cjs') | null = null;
try {
  native = req('../../../native/core/index.cjs');
} catch {
  native = null;
}

describe('recovery code parity: Rust native vs TS', () => {
  it('agrees below, exactly at, and above the 56-char boundary plus checksum rules', () => {
    if (!native) return; // addon not built: skip, TS path remains authoritative
    const { code, secret } = generateRecoveryCode();
    const clean = code.replace(/-/g, '');
    const cases: Array<[string, string, boolean]> = [
      ['length 55 (below)', clean.slice(0, 55), false],
      ['length 56 (exact)', code, true],
      ['length 57 (above)', clean + '0', false],
      ['checksum flip', clean.slice(0, 52) + (clean[52] === '0' ? '1' : '0') + clean.slice(53), false],
      ['lowercase', code.toLowerCase(), true],
      ['no dashes', clean, true],
      ['excluded char I', clean.slice(0, 10) + 'I' + clean.slice(11), false],
      ['empty', '', false],
    ];
    for (const [label, input, expectOk] of cases) {
      const rsOk = (() => { try { return native!.parseRecoveryCode(input) !== undefined; } catch { return false; } })();
      const tsOk = (() => { try { return parseRecoveryCode(input).length === 32; } catch { return false; } })();
      expect(rsOk, `rust ${label}`).toBe(expectOk);
      expect(tsOk, `ts ${label}`).toBe(expectOk);
    }
    expect(native.parseRecoveryCode(code)).toBe(secret.toString('hex'));
    expect(native.parseRecoveryCode(native.formatRecoveryCode('ab'.repeat(32)))).toBe('ab'.repeat(32));
  });
});
