import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

describe('ShortcutsRepo at scale', () => {
  it('5k shortcuts: list() stays under 10ms (per-keystroke omnibox path)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shscale-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new ShortcutsRepo({ db, bus: { emit() {}, on() {} }, settings: { get: () => ({}) } } as unknown as ConstructorParameters<typeof ShortcutsRepo>[0]);
    for (let i = 0; i < 5000; i++) repo.add({ title: `S${i}`, url: `https://s${i}.example/` });
    const t0 = performance.now();
    const rows = repo.list();
    const ms = performance.now() - t0;
    console.log(`list() at 5k shortcuts: ${ms.toFixed(2)}ms`);
    expect(rows.length).toBeGreaterThanOrEqual(5000);
    expect(ms).toBeLessThan(10);
  }, 60_000);
});
