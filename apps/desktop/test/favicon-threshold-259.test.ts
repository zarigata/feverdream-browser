import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

let db: Db;
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav259-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS favicons (domain TEXT PRIMARY KEY, data_url TEXT, updated_at INTEGER)');
};
beforeEach(setup);
afterEach(() => db.close());

const fakeFetch = (bytes: number) => (async () => ({
  ok: true,
  headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) },
  arrayBuffer: async () => new Uint8Array(bytes).buffer,
})) as unknown as typeof fetch;

describe('favicon threshold oracle 259 (MAX=65536)', () => {
  it('65535 cached, 65536 cached, 65537 rejected, 0 rejected', async () => {
    for (const [bytes, shouldCache] of [[0, false], [65535, true], [65536, true], [65537, false]] as const) {
      teardownReinit();
      const cache = new FaviconCache(db, fakeFetch(bytes));
      const result = await cache.resolveFavicon('https://example.com/');
      expect(result !== null, `bytes=${bytes}`).toBe(shouldCache);
      expect(cache.get('example.com') !== null, `bytes=${bytes}`).toBe(shouldCache);
    }
  });
});

function teardownReinit() { db.close(); setup(); }
