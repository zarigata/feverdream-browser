import { describe, it, expect, beforeAll } from 'vitest';

type Rect = { width: number; height: number; bottom: number };
let measureOverlay: (doc: Document) => number | 'full';

beforeAll(async () => {
  (globalThis as { window?: unknown }).window ??= {};
  ({ measureOverlay } = await import('../src/renderer/chrome/chromeMetrics'));
});

/** Minimal document: selector string -> matching element rects. */
function fakeDoc(matches: { full?: boolean; partial?: Rect[] }): Document {
  return {
    querySelector: (sel: string) => (sel.includes('.modal-backdrop') && matches.full ? {} : null),
    querySelectorAll: (sel: string) => {
      const els = sel.includes('.popover') ? (matches.partial ?? []).map((r) => ({ getBoundingClientRect: () => r })) : [];
      return { forEach: (cb: (el: { getBoundingClientRect: () => Rect }) => void) => els.forEach(cb) };
    },
  } as unknown as Document;
}

describe('measureOverlay', () => {
  it('nothing open reports 0 so the view shrinks back to the strip', () => {
    expect(measureOverlay(fakeDoc({}))).toBe(0);
  });

  it('a modal backdrop wins over any popover', () => {
    expect(measureOverlay(fakeDoc({ full: true, partial: [{ width: 10, height: 10, bottom: 300 }] }))).toBe('full');
  });

  it('takes the deepest popover bottom plus shadow room, rounding up', () => {
    const partial = [
      { width: 100, height: 50, bottom: 140.2 },
      { width: 200, height: 300, bottom: 420.5 },
    ];
    expect(measureOverlay(fakeDoc({ partial }))).toBe(429);
  });

  it('ignores zero-size (hidden) overlay elements', () => {
    expect(measureOverlay(fakeDoc({ partial: [{ width: 0, height: 0, bottom: 999 }] }))).toBe(0);
  });
});
