import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

describe('SidebarService.update order clamping', () => {
  it('negative, fractional, and NaN orders are clamped, not stored raw', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sbord-'));
    const db = new Db(path.join(dir, 'test.db'));
    const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
    const app = svc.add({ name: 'A', url: 'https://a.example/' });
    expect(svc.update(app.id, { order: -5 })?.order).toBe(0);
    expect(svc.update(app.id, { order: 3.9 })?.order).toBe(3);
    expect(svc.update(app.id, { order: Number.NaN })?.order).toBe(3);
    db.close();
  });
  it('id and partition are immutable via update', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sbord2-'));
    const db = new Db(path.join(dir, 'test.db'));
    const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
    const app = svc.add({ name: 'A', url: 'https://a.example/' });
    const updated = svc.update(app.id, { id: 'hacked', partition: 'evil' } as never);
    expect(updated?.id).toBe(app.id);
    expect(updated?.partition).toBe(app.partition);
    db.close();
  });
});
