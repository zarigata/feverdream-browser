import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-slug-'));
  const db = new Db(path.join(dir, 'test.db'));
  const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
  return { db, svc };
}

describe('SidebarService.add slugify boundaries', () => {
  it('all-separator names fall back to "app", then app-2, app-3', () => {
    const { db, svc } = makeSvc();
    const a = svc.add({ name: '---', url: 'https://a.example/' });
    const b = svc.add({ name: '!!!', url: 'https://b.example/' });
    const c = svc.add({ name: '🎉🎉', url: 'https://c.example/' });
    expect(a.id).toBe('app');
    expect(b.id).toBe('app-2');
    expect(c.id).toBe('app-3');
    db.close();
  });

  it('non-ASCII and separator runs collapse like Rust slugify', () => {
    const { db, svc } = makeSvc();
    expect(svc.add({ name: 'café au lait', url: 'https://a.example/' }).id).toBe('caf-au-lait');
    expect(svc.add({ name: 'İstanbul', url: 'https://b.example/' }).id).toBe('i-stanbul');
    expect(svc.add({ name: 'a--b__c', url: 'https://c.example/' }).id).toBe('a-b-c');
    db.close();
  });

  it('duplicate name suffix sequence skips an existing "my-app-2" id', () => {
    const { db, svc } = makeSvc();
    expect(svc.add({ name: 'my-app-2', url: 'https://a.example/' }).id).toBe('my-app-2');
    expect(svc.add({ name: 'my app', url: 'https://b.example/' }).id).toBe('my-app');
    // Next duplicate must skip taken my-app-2 and land on my-app-3.
    expect(svc.add({ name: 'my app', url: 'https://c.example/' }).id).toBe('my-app-3');
    db.close();
  });

  it('numeric-ish names keep digits; order is max+1 from -1 base', () => {
    const { db, svc } = makeSvc();
    const a = svc.add({ name: '3.14', url: 'https://a.example/' });
    expect(a.id).toBe('3-14');
    expect(a.order).toBe(8); // 7 seeded defaults occupy orders 1..7
    expect(svc.add({ name: 'Next', url: 'https://b.example/' }).order).toBe(9);
    db.close();
  });
});
