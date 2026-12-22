// Built-in local DNS: a hosts-file style rule list compiled into Chromium's
// `--host-resolver-rules` switch, so lookups are answered inside the browser
// before any system or DoH resolver sees them.
//
// Accepted lines (`#` starts a comment anywhere, `!` only at line start):
//   0.0.0.0 ads.example.com tracker.example   -> block (ERR_NAME_NOT_RESOLVED)
//   ::      ads.example.com                    -> block
//   block   *.doubleclick.net                  -> block
//   ads.example.com                            -> block (bare host)
//   192.168.1.10 nas.home                      -> map to address
//   ::1     dev.test                           -> map to IPv6 address

export const MAX_LOCAL_DNS_RULES = 5000;
export const MAX_LOCAL_DNS_TEXT = 200_000;
/** Chromium's token for "resolve to ERR_NAME_NOT_RESOLVED" (net/base/host_mapping_rules.cc). */
export const NOT_FOUND = '^NOTFOUND';

export interface LocalDnsRule {
  /** Lowercase hostname, optionally prefixed with `*.`. */
  host: string;
  /** IP literal, or null to block the name. */
  target: string | null;
}

export interface LocalDnsError {
  line: number;
  reason: string;
}

export interface LocalDnsParse {
  rules: LocalDnsRule[];
  errors: LocalDnsError[];
}

const LABEL_RE = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

export function isValidRuleHost(raw: string): boolean {
  if (!raw || raw.length > 253) return false;
  const host = raw.startsWith('*.') ? raw.slice(2) : raw;
  if (!host) return false;
  return host.split('.').every((label) => LABEL_RE.test(label));
}

export function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && (p === '0' || !p.startsWith('0')));
}

export function isIpv6(value: string): boolean {
  if (!value.includes(':') || !/^[0-9a-f:.]+$/i.test(value)) return false;
  const halves = value.split('::');
  if (halves.length > 2) return false;
  const groups = (s: string) => (s ? s.split(':') : []);
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const all = [...head, ...tail];
  // An embedded IPv4 tail counts as two groups.
  const last = all[all.length - 1];
  const v4Tail = last !== undefined && last.includes('.');
  if (v4Tail && !isIpv4(last)) return false;
  const hexGroups = v4Tail ? all.slice(0, -1) : all;
  if (!hexGroups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  const count = hexGroups.length + (v4Tail ? 2 : 0);
  return halves.length === 2 ? count <= 7 : count === 8;
}

/**
 * True for every spelling of 0.0.0.0 / :: (incl. ::0, 0::0, ::ffff:0.0.0.0). Mapping a
 * host to the unspecified address connects to the local machine, so these block instead.
 * `addr` must already be a valid, lowercased IP literal.
 */
function isUnspecified(addr: string): boolean {
  return /^[0:.]+$/.test(addr.replace(/ffff:(?=0\.0\.0\.0$)/, ''));
}

/**
 * Caps rules text at MAX_LOCAL_DNS_TEXT on a line boundary. A blind cut turns the
 * last line into a different rule ("10.0.0.1 nas.lan" -> "nas.la", a public domain)
 * and can split a surrogate pair, so a line crossing the cap is dropped whole.
 */
export function capLocalDnsText(text: string): string {
  if (text.length <= MAX_LOCAL_DNS_TEXT) return text;
  const next = text[MAX_LOCAL_DNS_TEXT];
  if (next === '\n' || next === '\r') return text.slice(0, MAX_LOCAL_DNS_TEXT);
  return text.slice(0, text.lastIndexOf('\n', MAX_LOCAL_DNS_TEXT - 1) + 1);
}

/** Parses hosts-file style text. First rule for a host wins; later duplicates are reported. */
export function parseLocalDnsRules(text: unknown): LocalDnsParse {
  const rules: LocalDnsRule[] = [];
  const errors: LocalDnsError[] = [];
  if (typeof text !== 'string') return { rules, errors };
  const seen = new Set<string>();
  const capped = capLocalDnsText(text);
  const lines = capped.split(/\r?\n/);
  if (capped.length < text.length) {
    const kept = capped.endsWith('\n') ? lines.length - 1 : lines.length;
    errors.push({ line: kept + 1, reason: `text limit (${MAX_LOCAL_DNS_TEXT} characters) reached; this and later lines ignored` });
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/#.*$/, '').trim();
    if (!line || line.startsWith('!')) continue;
    const tokens = line.split(/\s+/);
    let target: string | null = null;
    let hosts = tokens;
    const head = tokens[0].toLowerCase();
    if (head === 'block') {
      hosts = tokens.slice(1);
    } else if (isIpv4(head) || isIpv6(head)) {
      target = isUnspecified(head) ? null : head;
      hosts = tokens.slice(1);
    } else if (tokens.length > 1) {
      errors.push({ line: i + 1, reason: `invalid address "${tokens[0]}"` });
      continue;
    }
    if (hosts.length === 0) {
      errors.push({ line: i + 1, reason: 'missing hostname' });
      continue;
    }
    for (const rawHost of hosts) {
      const host = rawHost.toLowerCase().replace(/\.$/, '');
      if (!isValidRuleHost(host)) {
        errors.push({ line: i + 1, reason: `invalid hostname "${rawHost}"` });
        continue;
      }
      if (seen.has(host)) {
        errors.push({ line: i + 1, reason: `duplicate hostname "${host}"` });
        continue;
      }
      if (rules.length >= MAX_LOCAL_DNS_RULES) {
        errors.push({ line: i + 1, reason: `rule limit (${MAX_LOCAL_DNS_RULES}) reached; this and later hosts ignored` });
        return { rules, errors };
      }
      seen.add(host);
      rules.push({ host, target });
    }
  }
  return { rules, errors };
}

/**
 * Compiles rules for `--host-resolver-rules`. Chromium applies the first
 * matching MAP, so exact hosts go first, then wildcards from most to least
 * specific; ties keep the user's order.
 */
function compiledRules(rules: LocalDnsRule[]): string[] {
  return rules
    .map((r, i) => ({ r, i, wild: r.host.startsWith('*.'), depth: r.host.split('.').length }))
    .sort((a, b) => Number(a.wild) - Number(b.wild) || (a.wild ? b.depth - a.depth : 0) || a.i - b.i)
    .map(({ r }) => {
      const target = r.target === null ? NOT_FOUND : r.target.includes(':') ? `[${r.target}]` : r.target;
      return `MAP ${r.host} ${target}`;
    });
}

export function toHostResolverRules(rules: LocalDnsRule[]): string {
  return compiledRules(rules).join(', ');
}

/**
 * Chromium copies --host-resolver-rules onto the network service's command
 * line, so the value must stay under the OS argument limits (Windows ~32K
 * chars for the whole command line, Linux 128 KiB per argument).
 */
export function hostResolverRulesBudget(platform: string): number {
  if (platform === 'win32') return 24_000;
  if (platform === 'linux') return 120_000;
  return 400_000;
}

/** Keeps the highest-priority rules that fit in `maxChars`. */
export function fitHostResolverRules(rules: LocalDnsRule[], maxChars: number): { value: string; kept: number; dropped: number } {
  const all = compiledRules(rules);
  let length = 0;
  let kept = 0;
  for (const entry of all) {
    const next = length + (kept ? 2 : 0) + entry.length;
    if (next > maxChars) break;
    length = next;
    kept++;
  }
  return { value: all.slice(0, kept).join(', '), kept, dropped: all.length - kept };
}
