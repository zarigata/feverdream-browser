import { describe, expect, it, vi } from 'vitest';
import {
  buildAuthUrl,
  exchangeCode,
  fetchUserInfo,
  LoopbackOAuthServer,
  pkcePair,
  refreshAccessToken,
  revokeToken,
  runLoopbackFlow,
  type FetchFn,
} from '../src/main/oauth';
import {
  deviceBundleName,
  DriveAuthError,
  DriveClient,
  DriveApiError,
  META_FILE_NAME,
  escapeDriveQuery,
  isDeviceBundleFile,
} from '../src/main/drive';
import { GOOGLE_OAUTH_SCOPES } from '../src/shared/defaults';

// ---------------------------------------------------------------------------
// In-memory fake Google (OAuth + userinfo + Drive appDataFolder)
// ---------------------------------------------------------------------------

export interface FakeFile {
  id: string;
  name: string;
  content: string;
  modifiedTime: string;
  md5Checksum: string;
  appProperties?: Record<string, string>;
}

export class FakeGoogle {
  files = new Map<string, FakeFile>();
  revoked = new Set<string>();
  refreshes: string[] = [];
  codes = new Map<string, { challenge?: string; redirectUri: string }>();
  accessTokens = new Map<string, string>(); // token -> email
  refreshTokens = new Map<string, string>(); // refresh -> email
  private seq = 0;
  lastTokenRequest: URLSearchParams | null = null;
  expiredTokens = new Set<string>();

  issueAuthCode(code: string, redirectUri: string, challenge?: string): void {
    this.codes.set(code, { challenge, redirectUri });
  }

  fetchFn: FetchFn = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const bodyText = typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : '';

    // Token endpoint
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const params = new URLSearchParams(bodyText);
      this.lastTokenRequest = params;
      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        const code = params.get('code') ?? '';
        const issued = this.codes.get(code);
        if (!issued) return json({ error: 'invalid_grant', error_description: 'Bad code' }, 400);
        if (params.get('redirect_uri') !== issued.redirectUri) return json({ error: 'invalid_grant', error_description: 'redirect mismatch' }, 400);
        if (!params.get('code_verifier')) return json({ error: 'invalid_request', error_description: 'missing verifier' }, 400);
        if (issued.challenge) {
          const { createHash } = await import('node:crypto');
          const challenge = createHash('sha256').update(params.get('code_verifier')!).digest('base64url');
          if (challenge !== issued.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE mismatch' }, 400);
        }
        const email = `user-${code}@gmail.com`;
        const access = `access-${code}`;
        const refresh = `refresh-${code}`;
        this.accessTokens.set(access, email);
        this.refreshTokens.set(refresh, email);
        return json({
          access_token: access,
          refresh_token: refresh,
          expires_in: 3600,
          scope: GOOGLE_OAUTH_SCOPES,
          token_type: 'Bearer',
          id_token: 'id-token',
        });
      }
      if (grantType === 'refresh_token') {
        const refresh = params.get('refresh_token') ?? '';
        const email = this.refreshTokens.get(refresh);
        if (!email) return json({ error: 'invalid_grant', error_description: 'Invalid refresh token' }, 400);
        this.refreshes.push(refresh);
        const access = `access-${++this.seq}`;
        this.accessTokens.set(access, email);
        return json({ access_token: access, expires_in: 3600, token_type: 'Bearer', scope: GOOGLE_OAUTH_SCOPES });
      }
      return json({ error: 'unsupported_grant_type' }, 400);
    }

    // Revoke endpoint
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) {
      const params = new URLSearchParams(bodyText);
      const token = params.get('token') ?? '';
      if (!this.accessTokens.has(token) && !this.refreshTokens.has(token)) {
        return json({ error: 'invalid_token' }, 400);
      }
      this.revoked.add(token);
      this.accessTokens.delete(token);
      this.refreshTokens.delete(token);
      return new Response('', { status: 200 });
    }

    // Userinfo endpoint
    if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
      const auth = headers.get('Authorization') ?? '';
      const token = auth.replace(/^Bearer\s+/i, '');
      const email = this.accessTokens.get(token);
      if (!email) return json({ error: 'invalid_token' }, 401);
      return json({ email, name: 'Test User', picture: 'https://example.com/pic.png', sub: '12345' });
    }

    // Drive endpoints
    if (url.startsWith('https://www.googleapis.com/')) {
      const parsed = new URL(url);
      const token = (headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!this.accessTokens.has(token)) {
        return json({ error: { code: 401, message: 'Invalid Credentials', status: 'UNAUTHENTICATED' } }, 401);
      }
      return this.handleDrive(parsed, method, bodyText, headers);
    }

    return json({ error: 'unexpected url ' + url }, 500);
  };

  private async handleDrive(url: URL, method: string, bodyText: string, headers: Headers): Promise<Response> {
    const pathname = url.pathname;
    const isUpload = pathname.startsWith('/upload/drive/v3');
    const apiPath = isUpload ? pathname.replace('/upload/drive/v3', '') : pathname.replace('/drive/v3', '');

    if (apiPath === '/about' && method === 'GET') {
      return json({
        user: { displayName: 'Test User', emailAddress: 'user@gmail.com' },
        storageQuota: { limit: '1000000', usage: '1234', usageInDrive: '1234' },
      });
    }

    if (apiPath === '/files' && method === 'GET') {
      let files = [...this.files.values()];
      const q = url.searchParams.get('q') ?? '';
      const nameMatch = /name\s*=\s*'((?:\\.|[^'])*)'/.exec(q);
      if (nameMatch) {
        const wanted = nameMatch[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
        files = files.filter((f) => f.name === wanted);
      }
      const trashed = q.includes('trashed = false');
      void trashed;
      if (url.searchParams.get('spaces') !== 'appDataFolder') return json({ files: [] });
      return json({
        files: files.map((f) => ({
          id: f.id,
          name: f.name,
          size: String(Buffer.byteLength(f.content)),
          modifiedTime: f.modifiedTime,
          md5Checksum: f.md5Checksum,
          appProperties: f.appProperties,
        })),
      });
    }

    if (apiPath === '/files' && method === 'POST' && isUpload) {
      const { metadata, content } = parseMultipart(bodyText, headers.get('Content-Type') ?? '');
      if (metadata.parents && !(metadata.parents as string[]).includes('appDataFolder')) {
        return json({ error: { message: 'App data files must be in appDataFolder', code: 400 } }, 400);
      }
      const duplicateName = [...this.files.values()].some((f) => f.name === metadata.name);
      if (duplicateName && url.searchParams.get('failOnConflict') === '1') {
        // Real Drive allows duplicate names; our fake can simulate a conflict
        // response when a test asks for one.
        return json({ error: { message: 'File already exists', code: 409 } }, 409);
      }
      const file: FakeFile = {
        id: `file-${++this.seq}`,
        name: String(metadata.name),
        content,
        modifiedTime: new Date(1700000000000 + this.seq * 1000).toISOString(),
        md5Checksum: `md5-${content.length}`,
        appProperties: metadata.appProperties as Record<string, string> | undefined,
      };
      this.files.set(file.id, file);
      return json({ id: file.id, name: file.name, size: String(Buffer.byteLength(content)), modifiedTime: file.modifiedTime });
    }

    const fileIdMatch = /^\/files\/([^/]+)$/.exec(apiPath);
    if (fileIdMatch) {
      const fileId = decodeURIComponent(fileIdMatch[1]);
      const existing = this.files.get(fileId);
      if (method === 'GET') {
        if (!existing) return json({ error: { message: 'File not found', code: 404 } }, 404);
        if (url.searchParams.get('alt') === 'media') {
          return new Response(existing.content, { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return json({ id: existing.id, name: existing.name, size: String(Buffer.byteLength(existing.content)) });
      }
      if (method === 'PATCH' && isUpload) {
        if (!existing) return json({ error: { message: 'File not found', code: 404 } }, 404);
        const { metadata, content } = parseMultipart(bodyText, headers.get('Content-Type') ?? '');
        if (metadata.name) existing.name = String(metadata.name);
        if (metadata.appProperties) existing.appProperties = metadata.appProperties as Record<string, string>;
        existing.content = content;
        existing.modifiedTime = new Date(1700000000000 + ++this.seq * 1000).toISOString();
        existing.md5Checksum = `md5-${content.length}`;
        return json({ id: existing.id, name: existing.name, size: String(Buffer.byteLength(content)), modifiedTime: existing.modifiedTime });
      }
      if (method === 'DELETE') {
        if (!existing) return json({ error: { message: 'File not found', code: 404 } }, 404);
        this.files.delete(fileId);
        // Response() rejects a body for 204; a null body is valid.
        return new Response(null, { status: 204 });
      }
    }

    return json({ error: { message: `Unhandled fake drive route ${method} ${apiPath}`, code: 404 } }, 404);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function parseMultipart(body: string, contentType: string): { metadata: Record<string, unknown>; content: string } {
  const m = /boundary=([^;]+)/.exec(contentType);
  if (!m) throw new Error('missing multipart boundary');
  const boundary = m[1].trim().replace(/^"|"$/g, '');
  const parts = body.split(`--${boundary}`);
  let metadata: Record<string, unknown> = {};
  let content = '';
  for (const part of parts) {
    if (!part.startsWith('\r\n')) continue;
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd < 0) continue;
    const headers = part.slice(2, headerEnd);
    const value = part.slice(headerEnd + 4).replace(/\r\n$/, '');
    if (headers.includes('application/json')) metadata = JSON.parse(value) as Record<string, unknown>;
    else if (headers.includes('text/plain')) content = value;
  }
  return { metadata, content };
}

// ---------------------------------------------------------------------------
// OAuth tests
// ---------------------------------------------------------------------------

describe('OAuth helpers', () => {
  it('builds the authorization URL with offline PKCE parameters', () => {
    const url = new URL(
      buildAuthUrl({
        clientId: 'client-123',
        redirectUri: 'http://127.0.0.1:5555/callback',
        codeChallenge: 'challenge-abc',
        state: 'state-xyz',
        scopes: GOOGLE_OAUTH_SCOPES,
        loginHint: 'me@example.com',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5555/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-abc');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-xyz');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    expect(url.searchParams.get('login_hint')).toBe('me@example.com');
    expect(url.searchParams.get('scope')).toContain('drive.appdata');
  });

  it('creates S256 PKCE pairs', async () => {
    const { verifier, challenge } = pkcePair();
    const { createHash } = await import('node:crypto');
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(pkcePair().verifier).not.toBe(verifier);
  });

  it('exchanges codes, refreshes tokens, revokes and fetches user info', async () => {
    const google = new FakeGoogle();
    google.issueAuthCode('code-1', 'http://127.0.0.1:9999/callback');
    const tokens = await exchangeCode({
      code: 'code-1',
      codeVerifier: 'verifier',
      redirectUri: 'http://127.0.0.1:9999/callback',
      clientId: 'cid',
      fetchFn: google.fetchFn,
    });
    expect(tokens.accessToken).toBe('access-code-1');
    expect(tokens.refreshToken).toBe('refresh-code-1');
    expect(tokens.expiresIn).toBe(3600);
    expect(tokens.tokenType).toBe('Bearer');
    expect(tokens.idToken).toBe('id-token');
    expect(google.lastTokenRequest?.get('grant_type')).toBe('authorization_code');
    expect(google.lastTokenRequest?.get('client_id')).toBe('cid');
    expect(google.lastTokenRequest?.get('code_verifier')).toBe('verifier');

    const user = await fetchUserInfo(tokens.accessToken, google.fetchFn);
    expect(user).toMatchObject({ email: 'user-code-1@gmail.com', name: 'Test User', picture: 'https://example.com/pic.png', sub: '12345' });
    await expect(fetchUserInfo('bogus', google.fetchFn)).rejects.toThrow(/profile/i);

    const refreshed = await refreshAccessToken({ refreshToken: tokens.refreshToken!, clientId: 'cid', fetchFn: google.fetchFn });
    expect(refreshed.accessToken).not.toBe(tokens.accessToken);
    // Google omits refresh_token on refresh; the existing one is retained.
    expect(refreshed.refreshToken).toBe(tokens.refreshToken);
    await expect(refreshAccessToken({ refreshToken: 'nope', clientId: 'cid', fetchFn: google.fetchFn })).rejects.toThrow(/Token refresh failed/i);

    await revokeToken(tokens.refreshToken!, google.fetchFn);
    expect(google.revoked.has(tokens.refreshToken!)).toBe(true);
    await expect(revokeToken('unknown-token', google.fetchFn)).rejects.toThrow(/revocation failed/i);
  });

  it('rejects bad exchange codes', async () => {
    const google = new FakeGoogle();
    await expect(
      exchangeCode({ code: 'unknown', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:1/callback', clientId: 'cid', fetchFn: google.fetchFn }),
    ).rejects.toThrow(/Token exchange failed/i);
  });
});

describe('LoopbackOAuthServer', () => {
  it('collects code and state from the callback and serves HTML', async () => {
    const server = new LoopbackOAuthServer();
    const redirectUri = await server.start();
    expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const waiting = server.waitForCallback(5000);
    const res = await fetch(`${redirectUri}?code=abc&state=xyz`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.toLowerCase()).toContain('feverdream');
    const result = await waiting;
    expect(result).toEqual({ code: 'abc', state: 'xyz' });
    await server.close();

    // Unknown path returns 404 and does not settle the flow.
    const server2 = new LoopbackOAuthServer();
    const redirect2 = await server2.start();
    const notFound = await fetch(redirect2.replace('/callback', '/other'));
    expect(notFound.status).toBe(404);
    await server2.abort('done');
  });

  it('rejects error callbacks and times out', async () => {
    const server = new LoopbackOAuthServer();
    const redirectUri = await server.start();
    const waiting = server.waitForCallback(5000);
    await fetch(`${redirectUri}?error=access_denied&error_description=User%20denied`);
    await expect(waiting).rejects.toThrow(/access_denied/i);
    await server.close();

    const server2 = new LoopbackOAuthServer();
    const redirect2 = await server2.start();
    const timed = server2.waitForCallback(30);
    await expect(timed).rejects.toThrow(/timed out/i);
    await server2.close();
    void redirect2;
  });

  it('completes runLoopbackFlow end-to-end with a fake browser', async () => {
    const google = new FakeGoogle();
    let openedUrl = '';
    const tokens = await runLoopbackFlow({
      clientId: 'desktop-client',
      fetchFn: google.fetchFn,
      timeoutMs: 10_000,
      openExternal: async (url) => {
        openedUrl = url;
        const parsed = new URL(url);
        const redirectUri = parsed.searchParams.get('redirect_uri')!;
        const state = parsed.searchParams.get('state')!;
        const challenge = parsed.searchParams.get('code_challenge')!;
        expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
        expect(parsed.searchParams.get('access_type')).toBe('offline');
        google.issueAuthCode('loop-code', redirectUri, challenge);
        // Simulate the browser hitting the loopback callback asynchronously.
        setTimeout(() => {
          void fetch(`${redirectUri}?code=loop-code&state=${encodeURIComponent(state)}`).catch(() => undefined);
        }, 10);
      },
    });
    expect(openedUrl).toContain('https://accounts.google.com/o/oauth2/v2/auth?');
    expect(tokens.accessToken).toBe('access-loop-code');
    expect(tokens.refreshToken).toBe('refresh-loop-code');

    const user = await fetchUserInfo(tokens.accessToken, google.fetchFn);
    expect(user.email).toBe('user-loop-code@gmail.com');
  });

  it('fails runLoopbackFlow when the state is mismatched', async () => {
    const google = new FakeGoogle();
    await expect(
      runLoopbackFlow({
        clientId: 'desktop-client',
        fetchFn: google.fetchFn,
        timeoutMs: 5000,
        openExternal: async (url) => {
          const parsed = new URL(url);
          const redirectUri = parsed.searchParams.get('redirect_uri')!;
          const challenge = parsed.searchParams.get('code_challenge')!;
          google.issueAuthCode('bad-state-code', redirectUri, challenge);
          setTimeout(() => {
            void fetch(`${redirectUri}?code=bad-state-code&state=WRONG`).catch(() => undefined);
          }, 10);
        },
      }),
    ).rejects.toThrow(/state mismatch/i);
  });

  it('uses FEVERDREAM_GOOGLE_CLIENT_ID when no clientId passed', async () => {
    const prev = process.env.FEVERDREAM_GOOGLE_CLIENT_ID;
    process.env.FEVERDREAM_GOOGLE_CLIENT_ID = 'env-client';
    try {
      const google = new FakeGoogle();
      let opened = '';
      await runLoopbackFlow({
        fetchFn: google.fetchFn,
        timeoutMs: 5000,
        openExternal: async (url) => {
          opened = url;
          const parsed = new URL(url);
          expect(parsed.searchParams.get('client_id')).toBe('env-client');
          const redirectUri = parsed.searchParams.get('redirect_uri')!;
          const state = parsed.searchParams.get('state')!;
          google.issueAuthCode('env-code', redirectUri, parsed.searchParams.get('code_challenge')!);
          setTimeout(() => {
            void fetch(`${redirectUri}?code=env-code&state=${encodeURIComponent(state)}`).catch(() => undefined);
          }, 5);
        },
      });
      expect(opened).toContain('client_id=env-client');
    } finally {
      if (prev === undefined) delete process.env.FEVERDREAM_GOOGLE_CLIENT_ID;
      else process.env.FEVERDREAM_GOOGLE_CLIENT_ID = prev;
    }
  });
});

// ---------------------------------------------------------------------------
// DriveClient tests
// ---------------------------------------------------------------------------

describe('DriveClient', () => {
  function makeClient() {
    const google = new FakeGoogle();
    google.accessTokens.set('token-1', 'user@gmail.com');
    const client = new DriveClient({ accessToken: 'token-1', fetchFn: google.fetchFn });
    return { google, client };
  }

  it('creates, lists, downloads, updates and deletes appDataFolder files', async () => {
    const { google, client } = makeClient();

    expect(await client.listAppDataFiles()).toEqual([]);

    const created = await client.createOnly({ name: deviceBundleName('dev-a'), content: '{"hello":1}' });
    expect(created.id).toBeTruthy();
    expect(created.name).toBe('feverdream.devices/dev-a.fdbundle');

    const meta = await client.uploadText({ name: META_FILE_NAME, content: '{"vaultId":"v1"}', appProperties: { kind: 'meta' } });
    expect(meta.name).toBe(META_FILE_NAME);

    const files = await client.listAppDataFiles();
    expect(files.map((f) => f.name).sort()).toEqual([deviceBundleName('dev-a'), META_FILE_NAME].sort());
    expect(isDeviceBundleFile(deviceBundleName('dev-a'))).toBe(true);
    expect(isDeviceBundleFile(META_FILE_NAME)).toBe(false);

    // Filtered query by exact name
    const filtered = await client.listAppDataFiles(`name = '${escapeDriveQuery(deviceBundleName('dev-a'))}' and trashed = false`);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(created.id);

    expect(await client.getFileContent(created.id)).toBe('{"hello":1}');
    expect((await client.getFileMedia(created.id))?.toString('utf8')).toBe('{"hello":1}');
    expect(await client.getFileContent('does-not-exist')).toBeNull();
    expect(await client.getFileMedia('does-not-exist')).toBeNull();

    // Update via PATCH with fileId
    const updated = await client.uploadText({ name: deviceBundleName('dev-a'), content: '{"hello":2}', fileId: created.id });
    expect(updated.id).toBe(created.id);
    expect(await client.getFileContent(created.id)).toBe('{"hello":2}');
    expect(google.files.size).toBe(2);

    const about = await client.getAbout();
    expect(about.user.emailAddress).toBe('user@gmail.com');
    expect(about.storageQuota.limit).toBe('1000000');

    await client.deleteFile(created.id);
    expect(await client.getFileContent(created.id)).toBeNull();
    // Deleting a missing file is a no-op.
    await client.deleteFile(created.id);

    const remaining = await client.listAppDataFiles();
    expect(remaining.map((f) => f.name)).toEqual([META_FILE_NAME]);
  });

  it('throws DriveAuthError on 401 and DriveApiError on other failures', async () => {
    const { google, client } = makeClient();
    google.accessTokens.delete('token-1');
    await expect(client.listAppDataFiles()).rejects.toBeInstanceOf(DriveAuthError);
    await expect(client.createOnly({ name: 'x', content: 'y' })).rejects.toBeInstanceOf(DriveAuthError);

    // Valid token but a non-401 API error (409 conflict) surfaces as DriveApiError.
    google.accessTokens.set('token-1', 'user@gmail.com');
    await client.createOnly({ name: 'dup', content: 'a' });
    const conflictClient = new DriveClient({
      accessToken: 'token-1',
      fetchFn: (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
        url.searchParams.set('failOnConflict', '1');
        return google.fetchFn(url.toString(), init);
      },
    });
    await expect(conflictClient.createOnly({ name: 'dup', content: 'b' })).rejects.toBeInstanceOf(DriveApiError);
    try {
      await conflictClient.createOnly({ name: 'dup', content: 'b' });
    } catch (err) {
      expect((err as DriveApiError).status).toBe(409);
      expect((err as DriveApiError).message).toContain('File already exists');
    }
  });

  it('escapes query values', () => {
    expect(escapeDriveQuery("a'b\\c")).toBe("a\\'b\\\\c");
  });
});
