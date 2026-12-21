import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
  const db = new Db(path.join(dir, 'test.db'));
  const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
  return { db, svc };
}

describe('SidebarService.reorder on empty list', () => {
  it('reorder([]) after removing all seeded apps is a safe no-op', async () => {
    const { db, svc } = makeSvc();
    for (const app of svc.list()) await svc.remove(app.id);
    expect(svc.list()).toEqual([]);
    expect(() => svc.reorder([])).not.toThrow();
    expect(db.all<{ n: number }>('SELECT COUNT(*) AS n FROM sidebar_apps')[0].n).toBe(0);
  });
});
