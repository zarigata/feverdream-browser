import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sbadd-'));
  const db = new Db(path.join(dir, 'test.db'));
  const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
  return { db, svc };
}

describe('SidebarService.add input handling', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'whitespace'],
    ['javascript:alert(1)', 'dangerous scheme'],
    ['file:///etc/passwd', 'file scheme'],
    ['ftp://example.com', 'non-http scheme'],
  ])('add with %s (%s) throws', (url) => {
    const { svc } = makeSvc();
    expect(() => svc.add({ name: 'X', url })).toThrow();
  });
  it('duplicate names get unique slug ids', () => {
    const { db, svc } = makeSvc();
    const a = svc.add({ name: 'My App', url: 'https://a.example/' });
    const b = svc.add({ name: 'My App', url: 'https://b.example/' });
    const c = svc.add({ name: 'My App', url: 'https://c.example/' });
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(a.id).not.toBe(b.id);
    db.close();
  });
  it('blank name falls back to the URL', () => {
    const { db, svc } = makeSvc();
    const app = svc.add({ name: '  ', url: 'https://example.com/' });
    expect(app.name).toBe('https://example.com/');
    db.close();
  });
});
