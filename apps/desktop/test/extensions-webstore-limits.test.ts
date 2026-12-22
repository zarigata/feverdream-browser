import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService } from '../src/main/extensions';

const STORE_ID = 'cjpalhdlnbpafiamejdnhcphjbkeiagm';
let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extws-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const crx = (() => {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'Store Ext', version: '1.0' })));
  z.addFile('pad.bin', Buffer.alloc(4096, 7));
  const h = Buffer.alloc(12);
  h.write('Cr24', 0, 'latin1');
  h.writeUInt32LE(3, 4);
  h.writeUInt32LE(0, 8);
  return Buffer.concat([h, z.toBuffer()]);
})();

/** Body is streamed in 1 KB chunks so no Content-Length is known up front unless `withLength`. */
function respond(body: Buffer, opts: { withLength?: boolean; url?: string } = {}): typeof fetch {
  return (async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < body.length; i += 1024) c.enqueue(new Uint8Array(body.subarray(i, i + 1024)));
        c.close();
      },
    });
    const res = new Response(stream, { status: 200, headers: opts.withLength ? { 'content-length': String(body.length) } : {} });
    Object.defineProperty(res, 'url', { value: opts.url ?? 'https://clients2.googleusercontent.com/crx/blobs/x.crx' });
    return res;
  }) as unknown as typeof fetch;
}

const svc = async (fetchImpl: typeof fetch, maxPackageBytes: number) => {
  const s = new ExtensionsService({ dir: path.join(dir, 'ext'), getSession: () => ({ extensions: { loadExtension: async () => ({ id: 'x' }), removeExtension: () => undefined } }), chromeVersion: '156.0.0.0', fetchImpl, maxPackageBytes });
  await s.init();
  return s;
};

describe('Web Store download size cap (-1 / 0 / +1)', () => {
  for (const withLength of [false, true]) {
    it(`${withLength ? 'with' : 'without'} Content-Length`, async () => {
      const n = crx.length;
      expect((await (await svc(respond(crx, { withLength }), n + 1)).installFromWebStore(STORE_ID)).ok).toBe(true);
      expect((await (await svc(respond(crx, { withLength }), n)).installFromWebStore(STORE_ID)).ok).toBe(true);
      expect(await (await svc(respond(crx, { withLength }), n - 1)).installFromWebStore(STORE_ID)).toMatchObject({ ok: false, error: expect.stringMatching(/exceeds/) });
    });
  }
});

describe('Web Store redirect target', () => {
  it('rejects a download that ended on plain http (CRX signatures are not verified)', async () => {
    const r = await (await svc(respond(crx, { url: 'http://evil.test/x.crx' }), 1 << 20)).installFromWebStore(STORE_ID);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/https/) });
  });
});
