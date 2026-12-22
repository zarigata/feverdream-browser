// DNS-over-HTTPS provider registry shared by settings UI and main process.

export interface DohProvider {
  id: string;
  label: string;
  url: string;
}

export const DOH_PROVIDERS: DohProvider[] = [
  { id: 'cloudflare', label: 'Cloudflare (1.1.1.1)', url: 'https://cloudflare-dns.com/dns-query' },
  { id: 'quad9', label: 'Quad9', url: 'https://dns.quad9.net/dns-query' },
  { id: 'google', label: 'Google Public DNS', url: 'https://dns.google/dns-query' },
];

const PROVIDER_IDS = new Map(DOH_PROVIDERS.map((p) => [p.id, p.url]));

/** Maps a provider id (legacy UI value) or URL onto a normalized DoH URL. */
export function resolveDohUrl(provider: unknown): string | null {
  if (typeof provider !== 'string') return null;
  // The Rust core port (feverdream-core::doh) is byte-for-byte equivalent
  // (parity-tested); main-process callers go through rust-core.ts.
  const value = provider.trim();
  if (!value) return null;
  const mapped = PROVIDER_IDS.get(value.toLowerCase());
  if (mapped) return mapped;
  // Custom DoH endpoints must be public https: — a synced payload must not be
  // able to reroute all DNS through loopback/private/metadata resolvers.
  if (/^https:\/\//i.test(value)) {
    try {
      const host = new URL(value).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      const privateHost =
        host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host === '::1' || host.startsWith('::ffff:') ||
        /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|12[0-7])\.)/.test(host) ||
        /^(fe80|fc00|fd00|ff)/.test(host) || host.includes(':');
      if (!privateHost) return value;
    } catch { /* fall through */ }
  }
  return null;
}

/** Returns the canonical provider id for a stored DoH URL, or null for custom URLs. */
export function dohProviderId(provider: unknown): string | null {
  const url = resolveDohUrl(provider);
  if (!url) return null;
  const match = DOH_PROVIDERS.find((p) => p.url === url);
  return match ? match.id : null;
}
