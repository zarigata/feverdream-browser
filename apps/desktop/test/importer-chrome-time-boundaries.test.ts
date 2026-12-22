import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';
import type { AppContext } from '../src/main/contracts';

const CHROME_EPOCH_OFFSET_MS = 11644473600000;
const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function setupProfile() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-home-'));
  dirs.push(home);
  const root = path.join(home, '.config', 'google-chrome');
  const profile = path.join(root, 'Default');
  fs.mkdirSync(profile, { recursive: true });
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-import-')), 'test.db');
  dirs.push(path.dirname(dbPath));
  const db = new Db(dbPath);
  dbs.push(db);
  const bookmarks = new BookmarksRepo({ db } as unknown as AppContext);
  const history = new HistoryRepo({ db } as unknown as AppContext);
  const ctx = { db, bookmarks, history, bus: { emit() {} } } as unknown as AppContext;
  const importer = new Importer(ctx, { homeDir: home, platform: 'linux' });
  return { profile, importer, history, bookmarks };
}

function writeHistory(profile: string, rows: Array<[string, string, number | bigint, number | bigint]>) {
  const db = new DatabaseSync(path.join(profile, 'History'));
  db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)');
  for (const [url, title, count, time] of rows) {
    db.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)')
      .run(url, title, count as never, time as never);
  }
  db.close();
}

const chromeMs = (unixMs: number) => BigInt(Math.round((unixMs + CHROME_EPOCH_OFFSET_MS) * 1000));

describe('Importer chromeTimeToUnixMs boundaries', () => {
  it('Unix epoch 0 maps exactly (microseconds since 1601)', async () => {
    const { profile, importer, history } = setupProfile();
    writeHistory(profile, [['https://epoch.example/', 'Epoch', 1n, chromeMs(0)]]);
    const [detected] = await importer.detect();
    const summary = await importer.run(detected!.id, { passwords: false, bookmarks: false, history: true });
    expect(summary.history).toBe(1);
    expect(history.recent({ limit: 1 })[0]?.visitedAt).toBe(0);
  });

  it('visit_count 0 floors to 1; negative last_visit_time falls back to now', async () => {
    const { profile, importer, history } = setupProfile();
    writeHistory(profile, [
      ['https://zero.example/', 'Zero', 0n, -5n],
      ['https://neg.example/', 'Neg', 3n, 0n],
    ]);
    const [detected] = await importer.detect();
    const summary = await importer.run(detected!.id, { passwords: false, bookmarks: false, history: true });
    expect(summary.history).toBe(2);
    const entries = history.recent({ limit: 10 });
    const zero = entries.find((e) => e.url === 'https://zero.example/')!;
    expect(zero.visitCount).toBe(1);
    expect(zero.visitedAt).toBe(1_700_000_000_000); // fallback Date.now()
    const neg = entries.find((e) => e.url === 'https://neg.example/')!;
    expect(neg.visitCount).toBe(3); // preserved as-is
    expect(neg.visitedAt).toBe(1_700_000_000_000);
  });

  it('re-running the same import is idempotent (existing URLs skipped)', async () => {
    const { profile, importer, history } = setupProfile();
    writeHistory(profile, [['https://once.example/', 'Once', 2n, chromeMs(1_600_000_000_000)]]);
    const [detected] = await importer.detect();
    expect((await importer.run(detected!.id, { passwords: false, bookmarks: false, history: true })).history).toBe(1);
    const second = await importer.run(detected!.id, { passwords: false, bookmarks: false, history: true });
    expect(second.history).toBe(0);
    expect(second.skipped).toBe(1);
    expect(history.recent({ limit: 10 }).filter((e) => e.url === 'https://once.example/')).toHaveLength(1);
  });

  it('non-http history rows and malformed URLs are skipped', async () => {
    const { profile, importer } = setupProfile();
    writeHistory(profile, [
      ['file:///etc/passwd', 'File', 1n, chromeMs(1_600_000_000_000)],
      ['ftp://example.com/x', 'Ftp', 1n, chromeMs(1_600_000_000_000)],
    ]);
    const [detected] = await importer.detect();
    const summary = await importer.run(detected!.id, { passwords: false, bookmarks: false, history: true });
    expect(summary.history).toBe(0);
    expect(summary.skipped).toBe(2);
  });
});
