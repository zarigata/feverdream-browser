import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

describe('FaviconCache scale', () => {
  it('1000 lookups at 500 cached rows stay under 500ms', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-favscale-'));
    const db = new Db(path.join(dir, 't.db'));
    const cache = new FaviconCache(db);
    for (let i = 0; i < 500; i++) cache.set(`site${i}.example`, `data:image/svg+xml;base64,${i}`);
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) expect(cache.get(`site${i % 500}.example`)).not.toBeNull();
    expect(performance.now() - t0).toBeLessThan(500);
    expect(cache.get('unknown.example')).toBeNull();
    db.close();
  });
});
