// Chrome extension packages: CRX2/CRX3 unwrapping, Web Store id parsing,
// manifest validation and safe archive extraction plans. Pure (no Electron)
// so every boundary is unit-testable.
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';

export const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 250 * 1024 * 1024;
export const MAX_PACKAGE_ENTRIES = 20_000;

const CRX_MAGIC = 'Cr24';
const WEB_STORE_ID_RE = /^[a-p]{32}$/;
const VERSION_RE = /^\d{1,9}(\.\d{1,9}){0,3}$/;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Returns the embedded ZIP of a CRX2/CRX3 file, or the buffer itself when it is already a ZIP. */
export function unwrapCrx(buf: Buffer): Result<Buffer> {
  if (!buf || buf.length === 0) return { ok: false, error: 'empty extension package' };
  if (buf.length > MAX_PACKAGE_BYTES) return { ok: false, error: 'extension package exceeds 100 MB' };
  if (buf.length >= 4 && buf.toString('latin1', 0, 4) === 'PK\x03\x04') return { ok: true, value: buf };
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== CRX_MAGIC) return { ok: false, error: 'not a CRX or ZIP file' };
  const version = buf.readUInt32LE(4);
  let offset: number;
  if (version === 3) {
    offset = 12 + buf.readUInt32LE(8);
  } else if (version === 2) {
    if (buf.length < 16) return { ok: false, error: 'truncated CRX2 header' };
    offset = 16 + buf.readUInt32LE(8) + buf.readUInt32LE(12);
  } else {
    return { ok: false, error: `unsupported CRX version ${version}` };
  }
  if (offset + 4 > buf.length) return { ok: false, error: 'truncated CRX header' };
  if (buf.toString('latin1', offset, offset + 4) !== 'PK\x03\x04') return { ok: false, error: 'CRX payload is not a ZIP archive' };
  return { ok: true, value: buf.subarray(offset) };
}

/** Accepts a bare 32-letter id or any Chrome Web Store detail URL. */
export function parseWebStoreId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (WEB_STORE_ID_RE.test(value.toLowerCase())) return value.toLowerCase();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname !== 'chromewebstore.google.com' && url.hostname !== 'chrome.google.com') return null;
  const segment = url.pathname.split('/').filter(Boolean).reverse().find((s) => WEB_STORE_ID_RE.test(s));
  return segment ?? null;
}

export function webStoreDownloadUrl(id: string, chromeVersion: string): string {
  const x = encodeURIComponent(`id=${id}&uc`);
  return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${encodeURIComponent(chromeVersion)}&acceptformat=crx2,crx3&x=${x}`;
}

export interface ExtensionManifestInfo {
  manifestVersion: 2 | 3;
  name: string;
  version: string;
  description: string;
  defaultLocale: string | null;
  popup: string | null;
  icons: Record<string, string>;
}

export function isSafeRelPath(rel: string): boolean {
  if (!rel || rel.includes('\0')) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[a-zA-Z]:/.test(rel)) return false;
  return !rel.replace(/\\/g, '/').split('/').some((p) => p === '..' || p === '.' || p === '');
}

function relOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const rel = value.replace(/^\/+/, '');
  return isSafeRelPath(rel) ? rel : null;
}

export function validateExtensionManifest(raw: unknown): Result<ExtensionManifestInfo> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'manifest.json must be an object' };
  const m = raw as Record<string, unknown>;
  if (m.manifest_version !== 2 && m.manifest_version !== 3) return { ok: false, error: 'manifest_version must be 2 or 3' };
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 200) return { ok: false, error: 'manifest name is missing or too long' };
  if (typeof m.version !== 'string' || !VERSION_RE.test(m.version)) return { ok: false, error: 'manifest version is invalid' };
  const action = (m.manifest_version === 3 ? m.action : m.browser_action ?? m.page_action) as Record<string, unknown> | undefined;
  const icons: Record<string, string> = {};
  if (m.icons && typeof m.icons === 'object' && !Array.isArray(m.icons)) {
    for (const [size, rel] of Object.entries(m.icons as Record<string, unknown>)) {
      const safe = relOrNull(rel);
      if (/^\d{1,4}$/.test(size) && safe) icons[size] = safe;
    }
  }
  return {
    ok: true,
    value: {
      manifestVersion: m.manifest_version,
      name: m.name.trim(),
      version: m.version,
      description: typeof m.description === 'string' ? m.description.slice(0, 500) : '',
      defaultLocale: typeof m.default_locale === 'string' && /^[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8})?$/.test(m.default_locale) ? m.default_locale : null,
      popup: action && typeof action === 'object' ? relOrNull(action.default_popup) : null,
      icons,
    },
  };
}

/** Resolves `__MSG_key__` using a parsed `_locales/<locale>/messages.json`; keys are case-insensitive. */
export function localizeMessage(value: string, messages: unknown): string {
  const match = /^__MSG_([A-Za-z0-9_@]+)__$/.exec(value);
  if (!match || !messages || typeof messages !== 'object') return value;
  const key = match[1].toLowerCase();
  for (const [k, v] of Object.entries(messages as Record<string, unknown>)) {
    if (k.toLowerCase() === key && v && typeof v === 'object' && typeof (v as { message?: unknown }).message === 'string') {
      return (v as { message: string }).message;
    }
  }
  return value;
}

export interface ExtractionPlan {
  files: { name: string; data: Buffer }[];
  manifestRaw: unknown;
}

/** Validates every ZIP entry (traversal, absolute paths, size, count) before anything touches disk. */
export function planExtraction(zipBuf: Buffer): Result<ExtractionPlan> {
  let entries: AdmZip.IZipEntry[];
  try {
    entries = new AdmZip(zipBuf).getEntries();
  } catch {
    return { ok: false, error: 'extension archive is not a valid ZIP' };
  }
  if (entries.length > MAX_PACKAGE_ENTRIES) return { ok: false, error: `too many files (max ${MAX_PACKAGE_ENTRIES})` };
  const files: { name: string; data: Buffer }[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const entry of entries) {
    const raw = String((entry as unknown as { rawEntryName?: Buffer }).rawEntryName ?? entry.entryName ?? '');
    for (const candidate of [entry.entryName, raw]) {
      if (!candidate) continue;
      if (candidate.includes('\0') || candidate.startsWith('/') || candidate.startsWith('\\') || /^[a-zA-Z]:/.test(candidate)) {
        return { ok: false, error: `unsafe archive path: ${candidate}` };
      }
      if (candidate.replace(/\\/g, '/').split('/').some((s) => s === '..')) return { ok: false, error: `path traversal rejected: ${candidate}` };
    }
    if (entry.isDirectory) continue;
    const name = entry.entryName.replace(/\\/g, '/').replace(/^\.\/+/, '');
    if (!isSafeRelPath(name)) return { ok: false, error: `unsafe archive path: ${entry.entryName}` };
    if (seen.has(name.toLowerCase())) return { ok: false, error: `duplicate archive entry: ${name}` };
    seen.add(name.toLowerCase());
    const data = entry.getData();
    total += data.length;
    if (total > MAX_UNPACKED_BYTES) return { ok: false, error: 'unpacked extension exceeds 250 MB' };
    files.push({ name, data });
  }
  const manifest = files.find((f) => f.name === 'manifest.json');
  if (!manifest) return { ok: false, error: 'manifest.json is missing from the archive root' };
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(manifest.data.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'manifest.json is not valid JSON' };
  }
  return { ok: true, value: { files, manifestRaw } };
}

/** Stable directory id for non-store installs: `local-<slug>`. */
/**
 * Folder id for a non-store extension. Plain ASCII names keep a readable slug;
 * names the slug would mangle (non-ASCII, empty, longer than 40) get a short
 * hash of the full name so different extensions never overwrite each other.
 */
export function localExtensionId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug && slug.length <= 40 && /^[\x00-\x7f]*$/.test(name)) return `local-${slug}`;
  const head = slug.slice(0, 31).replace(/-+$/, '') || 'ext';
  return `local-${head}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
}

export function isValidExtensionDirId(id: unknown): id is string {
  return typeof id === 'string' && (WEB_STORE_ID_RE.test(id) || /^local-[a-z0-9-]{1,40}$/.test(id));
}
