import { describe, it, expect } from 'vitest';
import { DriveClient, DriveAuthError, DriveApiError, escapeDriveQuery, deviceBundleName, isDeviceBundleFile } from '../src/main/drive';
import type { FetchFn } from '../src/main/oauth';

function resp(status: number, body: unknown, asText = false): Response {
  return new Response(asText ? String(body) : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function client(handler: FetchFn): DriveClient {
  return new DriveClient({ accessToken: 'tok', fetchFn: handler, base: 'https://api.test/', uploadBase: 'https://up.test/' });
}

describe('DriveClient against disposable fake fetch', () => {
  it('constructor rejects empty token; trailing slashes trimmed from bases', async () => {
    expect(() => new DriveClient({ accessToken: '' })).toThrow(/access token/);
    const urls: string[] = [];
    const c = client(async (url) => { urls.push(url); return resp(200, { files: [] }); });
    await c.listAppDataFiles();
    expect(urls[0]).toBe('https://api.test/files?spaces=appDataFolder&fields=nextPageToken%2Cfiles%28id%2Cname%2Csize%2CmodifiedTime%2Cmd5Checksum%2CappProperties%29&pageSize=1000&q=trashed+%3D+false');
  });

  it('listAppDataFiles paginates via nextPageToken and preserves order', async () => {
    const pages: Record<string, unknown> = {
      '': { files: [{ id: '1', name: 'a' }], nextPageToken: 'p2' },
      p2: { files: [{ id: '2', name: 'b' }, { id: '3', name: 'c' }] },
    };
    const seen: string[] = [];
    const c = client(async (url) => {
      const tok = new URL(url).searchParams.get('pageToken') ?? '';
      seen.push(tok);
      return resp(200, pages[tok]);
    });
    const files = await c.listAppDataFiles("name contains 'x'");
    expect(files.map((f) => f.id)).toEqual(['1', '2', '3']);
    expect(seen).toEqual(['', 'p2']);
  });

  it('corrupt/missing JSON fields are tolerated: no files key -> empty, malformed page ignored', async () => {
    const c = client(async () => resp(200, { unexpected: true }));
    expect(await c.listAppDataFiles()).toEqual([]);
  });

  it('401 -> DriveAuthError (even with garbage body); 500 -> DriveApiError with message', async () => {
    const auth = client(async () => resp(401, 'not json', true));
    await expect(auth.getAbout()).rejects.toBeInstanceOf(DriveAuthError);
    const bad = client(async () => resp(500, { error: { status: 'INTERNAL', code: 500, message: 'boom' } }));
    await expect(bad.getAbout()).rejects.toMatchObject({ name: 'DriveApiError', status: 500, message: expect.stringContaining('boom') });
    const auth2 = client(async () => resp(401, { error: { message: 'token expired' } }));
    await expect(auth2.getAbout()).rejects.toBeInstanceOf(DriveAuthError);
  });

  it('getFileMedia: 404 -> null, 200 -> bytes, ids are URI-encoded', async () => {
    const urls: string[] = [];
    const c = client(async (url) => { urls.push(url); return resp(404, {}); });
    expect(await c.getFileMedia('weird/id with spaces')).toBeNull();
    expect(urls[0]).toContain('/files/weird%2Fid%20with%20spaces?');
    const ok = client(async () => new Response('hello', { status: 200 }));
    expect((await ok.getFileMedia('f1'))?.toString()).toBe('hello');
  });

  it('uploadText: POST creates with parents/mime, PATCH updates by id; Authorization header set', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const c = client(async (url, init) => {
      calls.push({ url, init: init as RequestInit });
      return resp(200, { id: 'new-id', name: 'n' });
    });
    await c.createOnly({ name: 'n', content: '{"x":1}' });
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Headers).get('Authorization')).toBe('Bearer tok');
    expect(String(calls[0].init.body)).toContain('"parents":["appDataFolder"]');
    await c.uploadText({ name: 'n', content: 'v2', fileId: 'abc/1' });
    expect(calls[1].init.method).toBe('PATCH');
    expect(calls[1].url).toContain('/files/abc%2F1?');
    expect(String(calls[1].init.body)).not.toContain('"parents"');
  });

  it('deleteFile: 404 is a no-op success, 403 throws DriveApiError', async () => {
    expect(await client(async () => resp(404, {})).deleteFile('x')).toBeUndefined();
    await expect(client(async () => resp(403, { error: 'forbidden' })).deleteFile('x')).rejects.toBeInstanceOf(DriveApiError);
  });

  it('getAbout fills missing fields with null (defaults on partial/corrupt payload)', async () => {
    const c = client(async () => resp(200, {}));
    expect(await c.getAbout()).toEqual({
      user: { displayName: null, emailAddress: null },
      storageQuota: { limit: null, usage: null, usageInDrive: null },
    });
  });

  it('helpers: escapeDriveQuery, device bundle name/round-trip', () => {
    expect(escapeDriveQuery("a'b\\c")).toBe("a\\'b\\\\c");
    expect(deviceBundleName('dev-1')).toBe('feverdream.devices/dev-1.fdbundle');
    expect(isDeviceBundleFile('feverdream.devices/dev-1.fdbundle')).toBe(true);
    expect(isDeviceBundleFile('feverdream.devices/dev-1.json')).toBe(false);
    expect(isDeviceBundleFile('other.fdbundle')).toBe(false);
  });
});
