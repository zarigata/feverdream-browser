import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

describe('ShortcutsRepo legacy raw-form rows', () => {
  it('adding the canonical form of a raw-stored URL does not duplicate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shraw-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new ShortcutsRepo({ db, bus: { emit() {}, on() {} }, settings: { get: () => ({}) } } as unknown as ConstructorParameters<typeof ShortcutsRepo>[0]);
    db.run('INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)', 'legacy', 'Legacy', 'HTTPS://EXAMPLE.COM:443/', null, null, 0);
    repo.add({ title: 'Canonical', url: 'https://example.com/' });
    const rows = db.all<{ id: string; title: string; url: string }>('SELECT id, title, url FROM newtab_shortcuts');
    const exampleRows = rows.filter((r) => r.url.toLowerCase().includes('example.com'));
    expect(exampleRows).toHaveLength(1);
    expect(exampleRows[0].id).toBe('legacy');
    expect(exampleRows[0].url).toBe('https://example.com/');
    expect(exampleRows[0].title).toBe('Canonical');
    db.close();
  });
});
