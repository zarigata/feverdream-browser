import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

function makeService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sburl-'));
  const db = new Db(path.join(dir, 'test.db'));
  const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
  return { db, svc };
}

describe('SidebarService.add URL forms', () => {
  it('canonicalizes case/port variants to one URL form', () => {
    const { db, svc } = makeService();
    const a = svc.add({ name: 'A', url: 'HTTPS://EXAMPLE.COM:443/' });
    const b = svc.add({ name: 'B', url: 'https://example.com/' });
    expect(a.url).toBe('https://example.com/');
    expect(b.url).toBe('https://example.com/');
    db.close();
  });
  it('slug collisions still yield unique ids and partitions', () => {
    const { db, svc } = makeService();
    const a = svc.add({ name: 'My App', url: 'https://a.example/' });
    const b = svc.add({ name: 'My App', url: 'https://b.example/' });
    expect(a.id).not.toBe(b.id);
    expect(a.partition).not.toBe(b.partition);
    db.close();
  });
});
