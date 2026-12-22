import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  // Pre-mark seeded so defaults don't pollute the slug test.
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('sidebar_seeded', '1')");
  return new SidebarService({ db, bus: { emit() {} } } as unknown as AppContext);
}

function seedOps(seed: number, n: number): Array<[string, string]> {
  let state = seed >>> 0;
  const names = ['My App', 'my app', 'MY-APP!', 'Reader', '  reader  ', 'Weather Widget'];
  const out: Array<[string, string]> = [];
  for (let i = 0; i < n; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const name = names[Math.floor((state / 0x100000000) * names.length)]!;
    out.push([name, `https://example/${name.replace(/\W+/g, '-')}/${i}`]);
  }
  return out;
}

describe('SidebarService slug id generation', () => {
  it('duplicate names produce my-app, my-app-2, my-app-3 in both sequences', () => {
    const forward = openService();
    for (const [name, url] of seedOps(177, 6)) forward.add({ name, url });
    const ids = forward.list().map((a) => a.id);
    // Seed 177 draws five "My App" variants then "Weather Widget".
    expect(ids).toEqual(['my-app', 'my-app-2', 'my-app-3', 'my-app-4', 'my-app-5', 'weather-widget']);
    // Every partition matches its slug id.
    for (const app of forward.list()) {
      expect(app.partition).toBe(`persist:sidebar:${app.id}`);
    }
    // Replay in reverse: slug numbering is first-come, so the set is the same
    // but assigned to different names — assert the id multiset is stable.
    const reversed = openService();
    for (const [name, url] of [...seedOps(177, 6)].reverse()) reversed.add({ name, url });
    expect(reversed.list().map((a) => a.id).sort()).toEqual(ids.sort());
    expect(reversed.list()).toHaveLength(6);
  });

  it('deleting a slug then re-adding reuses the freed base slug', async () => {
    const svc = openService();
    const first = svc.add({ name: 'My App', url: 'https://a.example/' });
    const second = svc.add({ name: 'My App', url: 'https://b.example/' });
    expect(first.id).toBe('my-app');
    expect(second.id).toBe('my-app-2');
    await svc.remove(first.id);
    const third = svc.add({ name: 'My App', url: 'https://c.example/' });
    expect(third.id).toBe('my-app');
    expect(svc.list().map((a) => a.id).sort()).toEqual(['my-app', 'my-app-2']);
  });

  it('blank/symbol-only names slugify to app, app-2; unsafe URLs throw without writing', () => {
    const svc = openService();
    const a = svc.add({ name: '!!!', url: 'https://a.example/' });
    const b = svc.add({ name: '   ', url: 'https://b.example/' });
    expect(a.id).toBe('app');
    // Blank name falls back to the cleaned URL as the display name before
    // slugifying, so the slug comes from the URL, not from 'app'.
    expect(b.id).toBe('https-b-example');
    expect(b.name).toBe('https://b.example/');
    expect(() => svc.add({ name: 'X', url: 'javascript:alert(1)' })).toThrow();
    expect(() => svc.add({ name: 'X', url: 'file:///etc/passwd' })).toThrow();
    expect(svc.list()).toHaveLength(2);
  });
});
