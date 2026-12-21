// Favicon cache backed by the `favicons` table, with lazy fetch + dedupe.
import type { Db } from './db';

const MAX_FAVICON_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 4000;

function domainFor(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function originFor(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

const NEGATIVE_TTL_MS = 5 * 60 * 1000;

export class FaviconCache {
  private readonly db: Db;
  private readonly inflight = new Map<string, Promise<string | null>>();
  private readonly fetchFn: typeof fetch;
  private readonly misses = new Map<string, number>();

  constructor(db: Db, fetchFn?: typeof fetch) {
    this.db = db;
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  get(domain: string): string | null {
    const key = (domain ?? '').toLowerCase().trim();
    if (!key) return null;
    try {
      const row = this.db.get<{ data_url: string }>('SELECT data_url FROM favicons WHERE domain = ?', key);
      return row?.data_url ?? null;
    } catch {
      return null;
    }
  }

  set(domain: string, dataUrl: string): void {
    const key = (domain ?? '').toLowerCase().trim();
    if (!key) return;
    try {
      this.db.run(
        `INSERT INTO favicons (domain, data_url, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET data_url = excluded.data_url, updated_at = excluded.updated_at`,
        key,
        dataUrl,
        Date.now(),
      );
    } catch {
      /* cache write failures are non-fatal */
    }
  }

  resolveFavicon(url: string): Promise<string | null> {
    const domain = domainFor(url);
    if (!domain) return Promise.resolve(null);

    const cached = this.get(domain);
    if (cached) return Promise.resolve(cached);

    // Negative cache (in-memory, short TTL): a domain that 404s / returns a
    // non-image should not refetch on every navigation.
    const missedAt = this.misses.get(domain);
    if (missedAt && Date.now() - missedAt < NEGATIVE_TTL_MS) return Promise.resolve(null);

    const existing = this.inflight.get(domain);
    if (existing) return existing;

    const origin = originFor(url);
    const task = this.fetchAndCache(domain, origin || `https://${domain}`).finally(() => {
      this.inflight.delete(domain);
    });
    this.inflight.set(domain, task);
    return task;
  }

  private async fetchAndCache(domain: string, origin: string): Promise<string | null> {
    try {
      const target = `${origin}/favicon.ico`;
      const res = await this.fetchFn(target, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase().trim();
      if (!contentType.startsWith('image/')) return null;
      const mime = contentType.split(';')[0].trim() || 'image/x-icon';
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0 || buffer.length > MAX_FAVICON_BYTES) return null;
      const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
      this.set(domain, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      if (!this.get(domain)) this.misses.set(domain, Date.now());
    }
  }
}

export async function faviconForUrl(
  url: string,
  cache: FaviconCache,
): Promise<string | null> {
  try {
    const domain = domainFor(url);
    if (!domain) return null;
    return await cache.resolveFavicon(url);
  } catch {
    return null;
  }
}
