// Google OAuth 2.0 for installed (desktop) apps: loopback redirect + PKCE.
// No Electron imports: external-browser launch and HTTP transport are injected.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  GOOGLE_OAUTH_AUTH_URL,
  GOOGLE_OAUTH_REVOKE_URL,
  GOOGLE_OAUTH_SCOPES,
  GOOGLE_OAUTH_TOKEN_URL,
} from '../shared/defaults';

export type FetchFn = typeof fetch;

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  scope: string;
  tokenType: string;
  idToken: string | null;
  /** Epoch ms when the access token expires. */
  obtainedAt: number;
}

export function getClientId(override?: string): string {
  return (override ?? process.env.FEVERDREAM_GOOGLE_CLIENT_ID ?? '').trim();
}

export function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(48));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function randomState(): string {
  return base64Url(randomBytes(24));
}

export interface BuildAuthUrlOpts {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scopes?: string;
  loginHint?: string;
}

export function buildAuthUrl(opts: BuildAuthUrlOpts): string {
  const params = new URLSearchParams();
  params.set('client_id', opts.clientId);
  params.set('redirect_uri', opts.redirectUri);
  params.set('response_type', 'code');
  params.set('scope', opts.scopes ?? GOOGLE_OAUTH_SCOPES);
  params.set('code_challenge', opts.codeChallenge);
  params.set('code_challenge_method', 'S256');
  params.set('state', opts.state);
  params.set('access_type', 'offline');
  params.set('prompt', 'consent');
  params.set('include_granted_scopes', 'true');
  if (opts.loginHint) params.set('login_hint', opts.loginHint);
  return `${GOOGLE_OAUTH_AUTH_URL}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Loopback redirect server
// ---------------------------------------------------------------------------

export interface LoopbackResult {
  code: string;
  state: string;
}

export class LoopbackOAuthServer {
  private server: http.Server | null = null;
  private port = 0;
  private resolvePending: ((result: LoopbackResult) => void) | null = null;
  private rejectPending: ((err: Error) => void) | null = null;
  private settled = false;
  private timeout: ReturnType<typeof setTimeout> | null = null;

  get redirectUri(): string {
    if (!this.port) throw new Error('OAuth loopback server not started');
    return `http://127.0.0.1:${this.port}/callback`;
  }

  async start(): Promise<string> {
    if (this.server) return this.redirectUri;
    const server = http.createServer((req, res) => this.handle(req, res));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo | null;
    if (!address || typeof address === 'string') {
      await this.close();
      throw new Error('Failed to bind OAuth loopback server');
    }
    this.port = address.port;
    return this.redirectUri;
  }

  waitForCallback(timeoutMs = 5 * 60 * 1000): Promise<LoopbackResult> {
    if (this.settled) return Promise.reject(new Error('OAuth flow already settled'));
    let resolveRef!: (result: LoopbackResult) => void;
    let rejectRef!: (err: Error) => void;
    const promise = new Promise<LoopbackResult>((resolve, reject) => {
      resolveRef = resolve;
      rejectRef = reject;
    });
    // A callback can settle the flow between waitForCallback() and the caller's
    // first await; attach a silent observer so that rejection is never unhandled.
    promise.catch(() => undefined);
    this.resolvePending = resolveRef;
    this.rejectPending = rejectRef;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      this.fail(new Error('OAuth flow timed out waiting for the browser'));
    }, timeoutMs);
    if (typeof this.timeout.unref === 'function') this.timeout.unref();
    return promise;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port || 1}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const error = url.searchParams.get('error');
      if (error) {
        const description = url.searchParams.get('error_description') || error;
        this.respondHtml(res, 'Sign-in failed', `Google returned: ${escapeHtml(description)}. You can close this tab.`);
        const message = description && description !== error ? `OAuth error: ${error} (${description})` : `OAuth error: ${error}`;
        this.settle({ error: new Error(message) });
        return;
      }
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state') ?? '';
      if (!code) {
        this.respondHtml(res, 'Sign-in failed', 'Missing authorization code. You can close this tab.');
        this.settle({ error: new Error('OAuth callback missing code') });
        return;
      }
      // Respond first so the browser tab is closed promptly even if the caller is slow.
      this.respondHtml(res, 'FeverDream is connected', 'You can close this tab and return to the browser.');
      this.settle({ result: { code, state } });
    } catch (err) {
      try {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal error');
      } catch {
        /* ignore */
      }
      this.settle({ error: err instanceof Error ? err : new Error(String(err)) });
    }
  }

  private respondHtml(res: http.ServerResponse, title: string, message: string): void {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;background:#0d0b14;color:#f4f1ff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center;max-width:420px"><h1>${escapeHtml(title)}</h1><p>${message}</p></div></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
    res.end(html);
  }

  private settle(outcome: { result?: LoopbackResult; error?: Error }): void {
    if (this.settled) return;
    this.settled = true;
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    const resolve = this.resolvePending;
    const reject = this.rejectPending;
    this.resolvePending = null;
    this.rejectPending = null;
    if (outcome.error) reject?.(outcome.error);
    else if (outcome.result) resolve?.(outcome.result);
  }

  private fail(err: Error): void {
    this.settle({ error: err });
  }

  async close(): Promise<void> {
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
        // Closing idle keep-alive sockets so the process can exit promptly.
        server.closeAllConnections?.();
      } catch {
        resolve();
      }
    });
  }

  /** Cancels any in-flight waitForCallback and closes the server. */
  async abort(reason = 'OAuth flow cancelled'): Promise<void> {
    this.settle({ error: new Error(reason) });
    await this.close();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// Token endpoint calls
// ---------------------------------------------------------------------------

async function readError(res: Response): Promise<string> {
  let body = '';
  try {
    body = await res.text();
  } catch {
    /* ignore */
  }
  try {
    const parsed = JSON.parse(body) as { error?: string; error_description?: string };
    if (parsed.error_description) return `${parsed.error}: ${parsed.error_description}`;
    if (parsed.error) return parsed.error;
  } catch {
    /* not JSON */
  }
  return body.slice(0, 200) || `HTTP ${res.status}`;
}

function tokenSetFromJson(json: Record<string, unknown>, fallbackRefreshToken?: string | null): TokenSet {
  const accessToken = json.access_token;
  if (typeof accessToken !== 'string' || !accessToken) throw new Error('Token response missing access_token');
  return {
    accessToken,
    refreshToken: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : (fallbackRefreshToken ?? null),
    expiresIn: typeof json.expires_in === 'number' ? json.expires_in : 3600,
    scope: typeof json.scope === 'string' ? json.scope : '',
    tokenType: typeof json.token_type === 'string' ? json.token_type : 'Bearer',
    idToken: typeof json.id_token === 'string' ? json.id_token : null,
    obtainedAt: Date.now(),
  };
}

export interface ExchangeCodeOpts {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  fetchFn?: FetchFn;
}

export async function exchangeCode(opts: ExchangeCodeOpts): Promise<TokenSet> {
  const fetchFn = opts.fetchFn ?? fetch;
  const body = new URLSearchParams();
  body.set('client_id', opts.clientId);
  body.set('code', opts.code);
  body.set('code_verifier', opts.codeVerifier);
  body.set('redirect_uri', opts.redirectUri);
  body.set('grant_type', 'authorization_code');
  const res = await fetchFn(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${await readError(res)}`);
  const json = (await res.json()) as Record<string, unknown>;
  return tokenSetFromJson(json);
}

export interface RefreshAccessTokenOpts {
  refreshToken: string;
  clientId: string;
  fetchFn?: FetchFn;
}

export async function refreshAccessToken(opts: RefreshAccessTokenOpts): Promise<TokenSet> {
  const fetchFn = opts.fetchFn ?? fetch;
  const body = new URLSearchParams();
  body.set('client_id', opts.clientId);
  body.set('refresh_token', opts.refreshToken);
  body.set('grant_type', 'refresh_token');
  const res = await fetchFn(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Token refresh failed: ${await readError(res)}`);
  const json = (await res.json()) as Record<string, unknown>;
  // Google usually omits refresh_token on refresh; keep using the existing one.
  return tokenSetFromJson(json, opts.refreshToken);
}

export async function revokeToken(token: string, fetchFn: FetchFn = fetch): Promise<void> {
  const body = new URLSearchParams();
  body.set('token', token);
  const res = await fetchFn(GOOGLE_OAUTH_REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Token revocation failed: ${await readError(res)}`);
}

export interface UserInfo {
  email: string | null;
  name: string | null;
  picture: string | null;
  sub: string | null;
}

export async function fetchUserInfo(accessToken: string, fetchFn: FetchFn = fetch): Promise<UserInfo> {
  const res = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Failed to fetch Google profile: ${await readError(res)}`);
  const json = (await res.json()) as Record<string, unknown>;
  return {
    email: typeof json.email === 'string' ? json.email : null,
    name: typeof json.name === 'string' ? json.name : null,
    picture: typeof json.picture === 'string' ? json.picture : null,
    sub: typeof json.sub === 'string' ? json.sub : null,
  };
}

// ---------------------------------------------------------------------------
// Full loopback flow
// ---------------------------------------------------------------------------

export interface RunLoopbackFlowOpts {
  clientId?: string;
  scopes?: string;
  fetchFn?: FetchFn;
  openExternal: (url: string) => Promise<void>;
  loginHint?: string;
  timeoutMs?: number;
}

export async function runLoopbackFlow(opts: RunLoopbackFlowOpts): Promise<TokenSet> {
  const clientId = getClientId(opts.clientId);
  if (!clientId) throw new Error('Google OAuth client ID is not configured');
  const fetchFn = opts.fetchFn ?? fetch;
  const server = new LoopbackOAuthServer();
  const redirectUri = await server.start();
  try {
    const { verifier, challenge } = pkcePair();
    const state = randomState();
    const authUrl = buildAuthUrl({
      clientId,
      redirectUri,
      codeChallenge: challenge,
      state,
      scopes: opts.scopes ?? GOOGLE_OAUTH_SCOPES,
      loginHint: opts.loginHint,
    });
    const callbackPromise = server.waitForCallback(opts.timeoutMs ?? 5 * 60 * 1000);
    try {
      await opts.openExternal(authUrl);
    } catch (err) {
      await server.abort('Failed to open browser');
      throw err;
    }
    const callback = await callbackPromise;
    if (callback.state !== state) throw new Error('OAuth state mismatch');
    return await exchangeCode({ code: callback.code, codeVerifier: verifier, redirectUri, clientId, fetchFn });
  } finally {
    await server.close();
  }
}
