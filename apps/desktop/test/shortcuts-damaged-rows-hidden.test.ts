import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

describe('ShortcutsRepo.list hides damaged rows (they would render as tiles and leak to search on click)', () => {
  it('only http(s) rows reach the new-tab page; order and legacy raw forms are kept', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shbad-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new ShortcutsRepo({ db, bus: { emit() {}, on() {} }, settings: { get: () => ({}) } } as unknown as ConstructorParameters<typeof ShortcutsRepo>[0]);
    db.run('DELETE FROM newtab_shortcuts');
    const rows: [string, string][] = [
      ['good', 'https://good.example/'],
      ['js', 'javascript:alert(1)'],
      ['legacy', 'HTTPS://LEGACY.EXAMPLE:443/'],
      ['file', 'file:///etc/passwd'],
      ['empty', ''],
      ['blank', '   '],
      ['bare', 'http://'],
      ['data', 'data:text/html,x'],
      ['internal', 'feverdream://settings'],
      ['plain', 'http://127.0.0.1:8080/x'],
    ];
    rows.forEach(([id, url], i) => db.run('INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, NULL, NULL, ?)', id, id, url, i));
    expect(repo.list().map((s) => s.id)).toEqual(['good', 'legacy', 'plain']);
    // Hidden, not deleted: user data on disk is untouched.
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM newtab_shortcuts')?.n).toBe(rows.length);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
