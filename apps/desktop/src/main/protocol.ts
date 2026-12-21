// Registers the internal feverdream:// scheme and serves renderer documents:
//   feverdream://internal/index.html?chrome=1|rail=1&windowId=…  → chrome / rail UI
//   feverdream://internal/index.internal.html?url=…&windowId=…   → internal pages app
//   feverdream://internal/assets/*                                → built renderer assets
//   feverdream://<page>?...                                       → internal pages app
//
// In development (FEVERDREAM_RENDERER_URL set) documents are loaded from the
// Vite dev server instead and this handler is not used.
import { protocol, net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseInternalUrl } from '../shared/url';
import { INTERNAL_DOC_CSP } from '../shared/csp';
import { log } from './logger';

export interface RendererPaths {
  chromeUrl(windowId: string): string;
  railUrl(windowId: string): string;
  internalUrl(internalUrl: string, windowId: string): string;
  rendererDir: string;
  devServerUrl: string | null;
}

export function registerInternalScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'feverdream',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        bypassCSP: false,
      },
    },
  ]);
}

export function createRendererPaths(rendererDir: string, devServerUrl: string | null): RendererPaths {
  const dev = devServerUrl ? devServerUrl.replace(/\/$/, '') : null;
  return {
    rendererDir,
    devServerUrl: dev,
    chromeUrl(windowId: string): string {
      const q = `?chrome=1&windowId=${encodeURIComponent(windowId)}`;
      return dev ? `${dev}/index.html${q}` : `feverdream://internal/index.html${q}`;
    },
    railUrl(windowId: string): string {
      const q = `?rail=1&windowId=${encodeURIComponent(windowId)}`;
      return dev ? `${dev}/index.html${q}` : `feverdream://internal/index.html${q}`;
    },
    internalUrl(internalUrl: string, windowId: string): string {
      const q = `url=${encodeURIComponent(internalUrl)}${windowId ? `&windowId=${encodeURIComponent(windowId)}` : ''}`;
      return dev ? `${dev}/index.internal.html?${q}` : `feverdream://internal/index.internal.html?${q}`;
    },
  };
}

/** Reads a file from disk through net.fetch (handles asar + file URLs). */
async function serveFile(filePath: string): Promise<Response> {
  return net.fetch(pathToFileURL(filePath).toString());
}

let activePaths: RendererPaths | null = null;
const handledSessions = new WeakSet<Electron.Session>();

async function handleProtocolRequest(paths: RendererPaths, request: Request): Promise<Response> {
  try {
    const u = new URL(request.url);
    const parsed = parseInternalUrl(request.url);
    if (!parsed) return new Response('Not found', { status: 404 });

    if (paths.devServerUrl) {
      // Dev: internal documents redirect to the Vite-served shell.
      const isDoc = !parsed.isAsset;
      const target = isDoc
        ? paths.internalUrl(`feverdream://${parsed.page}${u.search}`, u.searchParams.get('windowId') ?? '')
        : `${paths.devServerUrl}${u.pathname}${u.search}${u.hash}`;
      const res = await net.fetch(target);
      const headers = new Headers(res.headers);
      if (isDoc) headers.set('content-type', 'text/html; charset=utf-8');
      return new Response(res.body, { status: res.status, headers });
    }

    if (parsed.isAsset) {
      const rel = u.pathname.replace(/^\/+/, '');
      const base = path.normalize(paths.rendererDir);
      const candidate = path.normalize(path.join(base, rel));
      if (!candidate.startsWith(base + path.sep) && candidate !== base) return new Response('Not found', { status: 404 });
      // Resolve symlinks: a link planted inside rendererDir must not escape
      // it (lexical jail alone would serve the target).
      try {
        const realBase = fs.realpathSync(base);
        const realCandidate = fs.realpathSync(candidate);
        if (!realCandidate.startsWith(realBase + path.sep) && realCandidate !== realBase) return new Response('Not found', { status: 404 });
      } catch {
        return new Response('Not found', { status: 404 });
      }
      return serveFile(candidate);
    }

    // Documents: explicit shell names or any internal page host.
    let file = 'index.internal.html';
    if (parsed.page === 'index.html') file = 'index.html';
    const res = await serveFile(path.join(paths.rendererDir, file));
    if (res.status !== 200) return new Response('Not found', { status: 404 });
    const headers = new Headers(res.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', 'no-cache');
    headers.set('content-security-policy', INTERNAL_DOC_CSP);
    return new Response(res.body, { status: 200, headers });
  } catch (err) {
    log.error('feverdream:// handler failed for', request.url, err);
    return new Response('Internal error', { status: 500 });
  }
}

/**
 * Registers the feverdream:// handler on a session. Custom `partition`s (e.g.
 * `persist:feverdream`, `private:<windowId>`) do NOT inherit protocol handlers
 * from the default session, so every partition that hosts chrome/internal views
 * must be wired explicitly.
 */
export function ensureProtocolForSession(ses: Electron.Session): void {
  if (!activePaths || handledSessions.has(ses)) return;
  handledSessions.add(ses);
  ses.protocol.handle('feverdream', (request) => handleProtocolRequest(activePaths as RendererPaths, request));
}

export function installProtocolHandler(paths: RendererPaths): void {
  activePaths = paths;
  protocol.handle('feverdream', (request) => handleProtocolRequest(paths, request));
}
