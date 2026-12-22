import { describe, it, expect, vi, afterEach } from 'vitest';
import { MediaService } from '../src/main/media';
import type { AppContext } from '../src/main/contracts';

afterEach(() => vi.useRealTimers());

function svc() {
  const emits: number[] = [];
  const sent: unknown[] = [];
  const ctx = {
    db: { get: () => undefined, run: () => undefined, all: () => [] },
    bus: { emit: () => undefined },
    tabs: { get: () => null, list: () => [], getTabWebContents: () => ({ send: (_c: string, p: unknown) => sent.push(p) }) },
  } as unknown as AppContext;
  const media = new MediaService(ctx, { onChanged: (items) => emits.push(items.length) });
  return { media, emits, sent };
}

describe('MediaService change debounce: 99 / 100 / 101 ms', () => {
  it('one burst of updates emits exactly once, at 100 ms, with the final state', () => {
    vi.useFakeTimers();
    const { media, emits } = svc();
    media.update('t1', { site: 'a.example', playing: true });
    media.update('t1', { currentTime: 5 });
    media.update('t2', { site: 'b.example' });
    vi.advanceTimersByTime(99);
    expect(emits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(emits).toEqual([2]);
    vi.advanceTimersByTime(1);
    expect(emits).toEqual([2]);
  });

  it('an update after the emit starts a new window; flush() emits immediately and cancels the timer', () => {
    vi.useFakeTimers();
    const { media, emits } = svc();
    media.update('t1', { site: 'a.example' });
    vi.advanceTimersByTime(100);
    media.removeTab('t1');
    media.flush();
    expect(emits).toEqual([1, 0]);
    vi.advanceTimersByTime(500);
    expect(emits).toEqual([1, 0]);
    media.removeTab('missing');
    vi.advanceTimersByTime(500);
    expect(emits).toEqual([1, 0]);
  });
});

describe('MediaService.command clamps at -1 / 0 / +1 around the edges', () => {
  it('volume', () => {
    const { media } = svc();
    media.update('t', { site: 's', volume: 0.5 });
    const vol = (v: number) => { media.command('t', { command: 'volume', value: v } as never); return media.list()[0].volume; };
    expect([vol(-0.01), vol(0), vol(0.01)]).toEqual([0, 0, 0.01]);
    expect([vol(0.99), vol(1), vol(1.01)]).toEqual([0.99, 1, 1]);
    expect([vol(NaN), vol(Infinity)]).toEqual([1, 1]);
  });

  it('seek against duration 60', () => {
    const { media } = svc();
    media.update('t', { site: 's', duration: 60 });
    const seek = (v: number) => { media.command('t', { command: 'seek', value: v } as never); return media.list()[0].currentTime; };
    expect([seek(-1), seek(0), seek(1)]).toEqual([0, 0, 1]);
    expect([seek(59), seek(60), seek(61)]).toEqual([59, 60, 60]);
  });

  it('seek on live media (duration Infinity or 0) is not capped to 0', () => {
    const { media } = svc();
    media.update('live', { site: 's', duration: Infinity });
    media.command('live', { command: 'seek', value: 120 } as never);
    expect(media.list()[0].currentTime).toBe(120);
    media.update('live', { duration: 0 });
    media.command('live', { command: 'seek', value: 30 } as never);
    expect(media.list()[0].currentTime).toBe(30);
  });

  it('play/pause are idempotent; toggle twice is identity; commands for unknown tabs still reach the page', () => {
    vi.useFakeTimers();
    const { media, emits, sent } = svc();
    media.update('t', { site: 's', playing: false });
    vi.advanceTimersByTime(100);
    media.command('t', { command: 'pause' } as never);
    vi.advanceTimersByTime(100);
    expect(emits).toEqual([1]);
    media.command('t', { command: 'toggle' } as never);
    media.command('t', { command: 'toggle' } as never);
    expect(media.list()[0].playing).toBe(false);
    media.command('ghost', { command: 'play' } as never);
    expect(sent.at(-1)).toEqual({ command: 'play', value: undefined });
  });
});
