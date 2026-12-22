import { describe, it, expect } from 'vitest';
import { declaresOversize, countRules, MAX_LIST_BYTES } from '../src/main/filters';

function headers(value: string | null) {
  return { get: (name: string) => (name.toLowerCase() === 'content-length' ? value : null) };
}

// LCG seed 193 — permutation invariance for countRules.
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

describe('filters.ts: oversize + rule counting (Rust filters.rs parity)', () => {
  it('declaresOversize: MAX-1, MAX, MAX+1 and non-finite forms', () => {
    expect(declaresOversize(headers(String(MAX_LIST_BYTES - 1)))).toBe(false);
    expect(declaresOversize(headers(String(MAX_LIST_BYTES)))).toBe(false);
    expect(declaresOversize(headers(String(MAX_LIST_BYTES + 1)))).toBe(true);
    expect(declaresOversize(headers(`${MAX_LIST_BYTES}.5`))).toBe(true);
    expect(declaresOversize(headers('Infinity'))).toBe(false);
    expect(declaresOversize(headers('-1'))).toBe(false);
    expect(declaresOversize(headers(null))).toBe(false);
    expect(declaresOversize(undefined)).toBe(false);
  });

  it('countRules ignores comments/metadata/blanks and is permutation-invariant', () => {
    const rnd = lcg(193);
    const lines: string[] = [];
    for (let i = 0; i < 40; i++) {
      lines.push(
        [(`||host${i}.example^`), `! comment ${i}`, '[Adblock Plus 2.0]', '', `@@||allowed${i}.example^`][
          Math.floor(rnd() * 5)
        ],
      );
    }
    const text = lines.join('\n');
    const shuffled = [...lines];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    expect(countRules(shuffled.join('\n'))).toBe(countRules(text));
    expect(countRules(text)).toBe(
      lines.filter((l) => {
        const t = l.trim();
        return t && !t.startsWith('!') && !t.startsWith('[');
      }).length,
    );
    expect(countRules('  ' + text.replaceAll('\n', '  \n  '))).toBe(countRules(text));
  });

  it('countRules handles CRLF and whitespace-padded comment lines', () => {
    expect(countRules('||a.example^\r\n  ! comment\r\n\r\n[meta]\r\n||b.example^')).toBe(2);
  });
});
