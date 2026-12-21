import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

describe('PermissionService at scale', () => {
  it('10k stored decisions: check() stays sub-millisecond (PK lookup)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-'));
    const db = new Db(path.join(dir, 'test.db'));
    const svc = new PermissionService({ db } as unknown as ConstructorParameters<typeof PermissionService>[0]);
    db.tx(() => {
      for (let i = 0; i < 10_000; i++) {
        db.run('INSERT INTO permissions (origin, permission, decision, updated_at) VALUES (?, ?, ?, ?)', `https://o${i}.example`, 'camera', 'allow', 1);
      }
    });
    const t0 = performance.now();
    const N = 1000;
    for (let i = 0; i < N; i++) expect(svc.check(`https://o${i}.example`, 'camera')).toBe('allow');
    const per = (performance.now() - t0) / N;
    console.log(`check() at 10k rows: ${per.toFixed(4)}ms per call`);
    expect(per).toBeLessThan(1);
    expect(svc.check('https://unknown.example', 'camera')).toBe('ask');
    db.close();
  });
});
