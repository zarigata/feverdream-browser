import { describe, it, expect } from 'vitest';
import { DriveClient, DriveAuthError, DriveApiError, deviceBundleName, isDeviceBundleFile, escapeDriveQuery } from '../src/main/drive';

const resp = (status: number, json: unknown) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });

describe('DriveClient fake-fetch 280', () => {
  it('listAppDataFiles paginates via nextPageToken and stops without token', async () => {
    const calls: string[] = [];
    const fetchFn = async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return resp(200, { files: [{ id: '1', name: 'a' }], nextPageToken: 't2' });
      return resp(200, { files: [{ id: '2', name: 'b' }] });
    };
    const client = new DriveClient({ accessToken: 'tok', fetchFn: fetchFn as any });
    const files = await client.listAppDataFiles();
    expect(files.map((f) => f.id)).toEqual(['1', '2']);
    expect(calls[1]).toContain('pageToken=t2');
    expect(calls[0]).toContain('spaces=appDataFolder');
  });

  it('401 throws DriveAuthError; 404 on getFileMedia returns null; deleteFile 404 ok', async () => {
    const c401 = new DriveClient({ accessToken: 'bad', fetchFn: (async () => resp(401, { error: { message: 'nope', status: 'UNAUTHENTICATED' } })) as any });
    await expect(c401.listAppDataFiles()).rejects.toBeInstanceOf(DriveAuthError);
    const c404 = new DriveClient({ accessToken: 'tok', fetchFn: (async () => resp(404, {})) as any });
    expect(await c404.getFileMedia('missing')).toBeNull();
    await expect(c404.deleteFile('missing')).resolves.toBeUndefined();
  });

  it('uploadText POSTs new, PATCHes existing with encoded fileId; 500 throws DriveApiError', async () => {
    const seen: { method?: string; url: string }[] = [];
    const fetchFn = async (url: string, init: any) => { seen.push({ method: init.method, url }); return resp(200, { id: 'new1', name: 'x' }); };
    const client = new DriveClient({ accessToken: 'tok', fetchFn: fetchFn as any });
    await client.uploadText({ name: 'feverdream.devices/d1.fdbundle', content: '{}' });
    await client.uploadText({ name: 'x', content: '{}', fileId: 'a/b c' });
    expect(seen[0].method).toBe('POST');
    expect(seen[1].method).toBe('PATCH');
    expect(seen[1].url).toContain('/files/a%2Fb%20c?');
    const c500 = new DriveClient({ accessToken: 'tok', fetchFn: (async () => resp(500, { error: 'boom' })) as any });
    await expect(c500.uploadText({ name: 'x', content: '' })).rejects.toBeInstanceOf(DriveApiError);
  });

  it('naming + query escape boundaries', () => {
    expect(deviceBundleName('dev-1')).toBe('feverdream.devices/dev-1.fdbundle');
    expect(isDeviceBundleFile('feverdream.devices/dev-1.fdbundle')).toBe(true);
    expect(isDeviceBundleFile('feverdream.devices/dev-1.txt')).toBe(false);
    expect(isDeviceBundleFile('other.fdbundle')).toBe(false);
    expect(escapeDriveQuery("a'b\\c")).toBe("a\\'b\\\\c");
    expect(() => new DriveClient({ accessToken: '', fetchFn: fetch as any })).toThrow('requires an access token');
  });
});
