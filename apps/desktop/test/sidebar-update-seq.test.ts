import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
  const db = new Db(path.join(dir, 't.db'));
  const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as never);
  db.run('DELETE FROM sidebar_apps'); // clear seeded defaults
  return { db, svc };
}

describe('SidebarService update sequence', () => {
  it('bad order values clamp, invalid URL rejected, state persists', () => {
    const { db, svc } = make();
    const app = svc.add({ name: 'Mail', url: 'https://mail.example/' });
    expect(svc.update(app.id, { order: -5 })!.order).toBe(0);
    expect(svc.update(app.id, { order: 3.9 })!.order).toBe(3);
    expect(svc.update(app.id, { order: NaN })!.order).toBe(3);
    expect(svc.update(app.id, { order: Infinity })!.order).toBe(3);
    expect(svc.update(app.id, { url: 'javascript:alert(1)' })).toBeNull();
    expect(svc.list().find((a) => a.id === app.id)!.url).toBe('https://mail.example/');
    expect(svc.update('missing', { name: 'X' })).toBeNull();
    db.close();
  });
  it('duplicate names get unique slug ids; URL update canonicalizes', () => {
    const { db, svc } = make();
    const a = svc.add({ name: 'App', url: 'https://a.example/' });
    const b = svc.add({ name: 'App', url: 'https://b.example/' });
    expect(b.id).toBe('app-2');
    expect(svc.update(b.id, { url: 'HTTPS://B.EXAMPLE:443/' })!.url).toBe('https://b.example/');
    expect(svc.list()).toHaveLength(2);
    db.close();
  });
  it('remove then re-add same name reuses base slug', () => {
    const { db, svc } = make();
    const a = svc.add({ name: 'App', url: 'https://a.example/' });
    svc.remove(a.id);
    const b = svc.add({ name: 'App', url: 'https://a.example/' });
    expect(b.id).toBe('app');
    db.close();
  });
});
