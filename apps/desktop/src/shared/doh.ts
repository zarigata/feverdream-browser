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
  const value = provider.trim();
  if (!value) return null;
  const mapped = PROVIDER_IDS.get(value.toLowerCase());
  if (mapped) return mapped;
  if (/^https:\/\//i.test(value)) return value;
  return null;
}

/** Returns the canonical provider id for a stored DoH URL, or null for custom URLs. */
export function dohProviderId(provider: unknown): string | null {
  const url = resolveDohUrl(provider);
  if (!url) return null;
  const match = DOH_PROVIDERS.find((p) => p.url === url);
  return match ? match.id : null;
}
