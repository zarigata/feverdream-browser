// Customization mods (.fmod ZIP packages): validation, install/uninstall,
// activation and asset serving. No top-level Electron import — dialogs are
// loaded lazily inside installFile/exportMod so the service is unit-testable
// in plain Node.
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BUILTIN_MODS } from '../shared/defaults';
import type { ModImportResult } from '../shared/ipc';
import type { InstalledMod, ModManifest, ModSoundSet } from '../shared/types';
import type { AppContext, ModsServiceContract } from './contracts';

export interface ModsServiceOptions {
  modsDir: string;
  assetsDir: string;
  onChanged?: (mods: InstalledMod[]) => void;
}

interface StoredMod {
  manifest: ModManifest;
  enabled: boolean;
  installedAt: number;
  source: 'file' | 'url';
  sizeBytes: number;
}

interface ModsIndex {
  version: 1;
  mods: StoredMod[];
}

const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
const MAX_ENTRIES = 200;
const MAX_ZIP_BYTES = 15 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  '.json',
  '.css',
  '.txt',
  '.wav',
  '.ogg',
  '.mp3',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.webm',
  '.woff2',
  '.ttf',
  '.otf',
  '.cur',
  '.ani',
]);

const BINARY_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.cur': 'image/x-icon',
  '.ani': 'application/x-navi-animation',
};

const TEXT_EXTENSIONS = new Set(['.json', '.css', '.txt']);
const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const THEME_KEY_RE = /^--fd-[a-z0-9-]+$/;
const THEME_VALUE_BAD = /[;{}<>\\]|url\s*\(|expression\s*\(|javascript:|@import|\/\*|\*\/|[\u0000-\u001f\u007f]/i;
const CSS_SCRIPT_RE = /<\s*\/?\s*script|javascript\s*:|expression\s*\(|behavior\s*:|@import\s+url\s*\(\s*['"]?\s*(?:javascript|data:text\/html)/i;

function extOf(name: string): string {
  return path.extname(name).toLowerCase();
}

function normalizeEntryName(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\/+/, '');
}

function isSafeRelPath(rel: string): boolean {
  if (!rel || typeof rel !== 'string') return false;
  if (rel.includes('\0')) return false;
  if (rel.startsWith('/') || rel.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(rel)) return false;
  const parts = rel.replace(/\\/g, '/').split('/');
  if (parts.some((p) => p === '..' || p === '.' || p === '')) return false;
  return true;
}

function isSafeThemeValue(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 200) return false;
  if (THEME_VALUE_BAD.test(value)) return false;
  return true;
}

function validateManifest(raw: unknown): { ok: true; manifest: ModManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'manifest.json must be a JSON object' };
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !ID_RE.test(m.id)) {
    return { ok: false, error: 'manifest.id must be a slug (a-z, 0-9, dash; 2-41 chars)' };
  }
  if (BUILTIN_MODS.some((b) => b.id === m.id)) {
    return { ok: false, error: `manifest.id "${m.id}" collides with a built-in mod` };
  }
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.trim().length > 80) {
    return { ok: false, error: 'manifest.name is required (<= 80 chars)' };
  }
  if (typeof m.version !== 'string' || !VERSION_RE.test(m.version)) {
    return { ok: false, error: 'manifest.version must be semver-ish (e.g. 1.0.0)' };
  }
  if (typeof m.author !== 'string' || !m.author.trim() || m.author.trim().length > 80) {
    return { ok: false, error: 'manifest.author is required (<= 80 chars)' };
  }
  if (m.schemaVersion !== 1) {
    return { ok: false, error: 'manifest.schemaVersion must be 1' };
  }

  const manifest: ModManifest = {
    id: m.id,
    name: m.name.trim(),
    version: m.version,
    author: m.author.trim(),
    schemaVersion: 1,
  };

  if (m.description !== undefined) {
    if (typeof m.description !== 'string' || m.description.length > 2000) {
      return { ok: false, error: 'manifest.description must be a string (<= 2000 chars)' };
    }
    manifest.description = m.description;
  }

  if (m.theme !== undefined) {
    if (!m.theme || typeof m.theme !== 'object' || Array.isArray(m.theme)) {
      return { ok: false, error: 'manifest.theme must be an object of CSS custom properties' };
    }
    const theme: Record<string, string> = {};
    for (const [key, value] of Object.entries(m.theme as Record<string, unknown>)) {
      if (!THEME_KEY_RE.test(key)) {
        return { ok: false, error: `manifest.theme key "${key}" must match --fd-*` };
      }
      if (!isSafeThemeValue(value)) {
        return { ok: false, error: `manifest.theme["${key}"] contains unsafe characters` };
      }
      theme[key] = value;
    }
    manifest.theme = theme;
  }

  for (const key of ['wallpaper', 'font', 'cursor', 'music', 'splash'] as const) {
    const value = m[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !isSafeRelPath(value)) {
      return { ok: false, error: `manifest.${key} must be a safe relative path` };
    }
    if (!ALLOWED_EXTENSIONS.has(extOf(value))) {
      return { ok: false, error: `manifest.${key} has a disallowed file extension` };
    }
    manifest[key] = value;
  }

  if (m.icons !== undefined) {
    if (!m.icons || typeof m.icons !== 'object' || Array.isArray(m.icons)) {
      return { ok: false, error: 'manifest.icons must be an object' };
    }
    const icons: Record<string, string> = {};
    for (const [key, value] of Object.entries(m.icons as Record<string, unknown>)) {
      if (typeof value !== 'string' || !isSafeRelPath(value)) {
        return { ok: false, error: `manifest.icons["${key}"] must be a safe relative path` };
      }
      if (!ALLOWED_EXTENSIONS.has(extOf(value))) {
        return { ok: false, error: `manifest.icons["${key}"] has a disallowed extension` };
      }
      icons[key] = value;
    }
    manifest.icons = icons;
  }

  if (m.sounds !== undefined) {
    if (!m.sounds || typeof m.sounds !== 'object' || Array.isArray(m.sounds)) {
      return { ok: false, error: 'manifest.sounds must be an object' };
    }
    const allowedSoundKeys: (keyof ModSoundSet)[] = [
      'click',
      'tabOpen',
      'tabClose',
      'navigate',
      'download',
      'error',
      'toggle',
      'keyPress',
      'startup',
    ];
    const sounds: ModSoundSet = {};
    for (const key of allowedSoundKeys) {
      const value = (m.sounds as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !isSafeRelPath(value)) {
        return { ok: false, error: `manifest.sounds.${key} must be a safe relative path` };
      }
      const ext = extOf(value);
      if (ext !== '.wav' && ext !== '.ogg' && ext !== '.mp3') {
        return { ok: false, error: `manifest.sounds.${key} must be .wav, .ogg or .mp3` };
      }
      sounds[key] = value;
    }
    manifest.sounds = sounds;
  }

  if (m.speedDialLayout !== undefined) {
    if (m.speedDialLayout !== 'grid' && m.speedDialLayout !== 'list' && m.speedDialLayout !== 'large') {
      return { ok: false, error: 'manifest.speedDialLayout must be grid, list or large' };
    }
    manifest.speedDialLayout = m.speedDialLayout;
  }

  return { ok: true, manifest };
}

interface ValidatedEntry {
  name: string;
  data: Buffer;
}

interface ValidatedMod {
  manifest: ModManifest;
  entries: ValidatedEntry[];
  sizeBytes: number;
}

function validateZipBuffer(buf: Buffer): { ok: true; mod: ValidatedMod } | { ok: false; error: string } {
  if (!buf || buf.length === 0) return { ok: false, error: 'empty mod archive' };
  if (buf.length > MAX_ZIP_BYTES) return { ok: false, error: 'mod archive exceeds 15 MB' };

  let zip: AdmZip;
  try {
    zip = new AdmZip(buf);
  } catch {
    return { ok: false, error: 'not a valid ZIP/.fmod archive' };
  }

  let entries: AdmZip.IZipEntry[];
  try {
    entries = zip.getEntries();
  } catch {
    return { ok: false, error: 'unable to read archive entries' };
  }
  // Folder entries (written by Finder/Explorer zips) don't count as files, but the
  // raw entry count is still bounded so a hostile archive can't make us scan forever.
  if (entries.length > MAX_ENTRIES * 2 || entries.filter((e) => !e.isDirectory).length > MAX_ENTRIES) {
    return { ok: false, error: `too many files (max ${MAX_ENTRIES})` };
  }

  // AdmZip sanitizes entry names while reading ZIP headers (stripping `../`
  // and leading slashes), so inspect the raw central-directory names as well
  // to reject traversal/absolute paths that were present in the archive.
  let headerTotal = 0;
  for (const entry of entries) {
    const rawName = entry.entryName || '';
    const archiveName = String((entry as unknown as { rawEntryName?: Buffer }).rawEntryName ?? '');
    const inspected = [rawName, archiveName];
    for (const candidate of inspected) {
      if (!candidate) continue;
      if (candidate.includes('\0')) return { ok: false, error: 'archive entry contains a null byte' };
      if (candidate.startsWith('/') || candidate.startsWith('\\') || /^[a-zA-Z]:/.test(candidate)) {
        return { ok: false, error: `archive entry has an absolute path: ${candidate}` };
      }
      if (candidate.replace(/\\/g, '/').split('/').some((s) => s === '..')) {
        return { ok: false, error: `path traversal rejected: ${candidate}` };
      }
    }
    const name = normalizeEntryName(rawName);
    if (!name) return { ok: false, error: 'archive contains an entry with an empty name' };
    if (entry.isDirectory) continue;
    if (!isSafeRelPath(name)) return { ok: false, error: `unsafe archive path: ${rawName}` };
    const ext = extOf(name);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return { ok: false, error: `file type not allowed: ${name}` };
    }
    headerTotal += Number(entry.header?.size ?? 0);
    if (headerTotal > MAX_TOTAL_BYTES) {
      return { ok: false, error: 'uncompressed mod size exceeds 15 MB' };
    }
  }

  const manifestEntry = entries.find(
    (e) => !e.isDirectory && normalizeEntryName(e.entryName || '').toLowerCase() === 'manifest.json',
  );
  if (!manifestEntry) return { ok: false, error: 'manifest.json is missing from the archive root' };

  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(manifestEntry.getData().toString('utf8'));
  } catch {
    return { ok: false, error: 'manifest.json is not valid JSON' };
  }
  const validated = validateManifest(manifestRaw);
  if (!validated.ok) return validated;
  const manifest = validated.manifest;

  const resultEntries: ValidatedEntry[] = [];
  let actualTotal = 0;
  const names = new Set<string>();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = normalizeEntryName(entry.entryName || '');
    if (names.has(name)) return { ok: false, error: `duplicate archive entry: ${name}` };
    names.add(name);
    const data = entry.getData();
    actualTotal += data.length;
    if (actualTotal > MAX_TOTAL_BYTES) {
      return { ok: false, error: 'uncompressed mod size exceeds 15 MB' };
    }
    const ext = extOf(name);
    if (ext === '.css' || ext === '.txt') {
      const text = data.toString('utf8');
      if (CSS_SCRIPT_RE.test(text)) return { ok: false, error: `script-like content rejected in ${name}` };
      if (ext === '.css' && /<\s*\/?\s*script/i.test(text)) {
        return { ok: false, error: `script-like content rejected in ${name}` };
      }
    }
    resultEntries.push({ name, data });
  }

  // Referenced paths must exist in the archive.
  const fileSet = new Set(resultEntries.map((e) => e.name));
  const checkRef = (key: string, rel: string | undefined): string | null => {
    if (!rel) return null;
    if (!fileSet.has(normalizeEntryName(rel))) return `manifest.${key} references missing file: ${rel}`;
    return null;
  };
  for (const key of ['wallpaper', 'font', 'cursor', 'music', 'splash'] as const) {
    const err = checkRef(key, manifest[key]);
    if (err) return { ok: false, error: err };
  }
  if (manifest.icons) {
    for (const [key, rel] of Object.entries(manifest.icons)) {
      const err = checkRef(`icons.${key}`, rel);
      if (err) return { ok: false, error: err };
    }
  }
  if (manifest.sounds) {
    for (const [key, rel] of Object.entries(manifest.sounds)) {
      const err = checkRef(`sounds.${key}`, rel);
      if (err) return { ok: false, error: err };
    }
  }

  return { ok: true, mod: { manifest, entries: resultEntries, sizeBytes: actualTotal } };
}

function builtinInstalled(assetsDir: string, manifest: ModManifest): InstalledMod {
  return {
    manifest: { ...manifest, theme: { ...(manifest.theme ?? {}) } },
    dir: path.join(assetsDir, 'builtin', manifest.id),
    enabled: true,
    installedAt: 0,
    source: 'builtin',
    sizeBytes: 0,
  };
}

function soundKeyToFileCandidates(key: string): string[] {
  return [`${key}.wav`, `${key}.ogg`, `${key}.mp3`];
}

export class ModsService implements ModsServiceContract {
  private readonly ctx: AppContext;
  private readonly modsDir: string;
  private readonly assetsDir: string;
  private readonly onChanged?: (mods: InstalledMod[]) => void;
  private index: StoredMod[] = [];
  private loaded = false;

  constructor(ctx: AppContext, opts: ModsServiceOptions) {
    this.ctx = ctx;
    this.modsDir = opts.modsDir;
    this.assetsDir = opts.assetsDir;
    this.onChanged = opts.onChanged;
  }

  /* ------------------------------------------------------------------ */
  /* Persistence                                                         */
  /* ------------------------------------------------------------------ */

  private indexPath(): string {
    return path.join(this.modsDir, 'mods.json');
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.modsDir, { recursive: true });
    fs.mkdirSync(path.join(this.modsDir, 'tmp'), { recursive: true });
  }

  private loadIndex(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.index = [];
    try {
      this.ensureDirs();
      const file = this.indexPath();
      let raw: Partial<ModsIndex> | StoredMod[] | null = null;
      try {
        raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ModsIndex> | StoredMod[];
      } catch {
        raw = null;
      }
      if (!raw || (!Array.isArray(raw) && !Array.isArray(raw.mods))) {
        // Missing or unreadable index (e.g. a crash mid-write): the extracted mod
        // dirs are still the source of truth, so rebuild instead of forgetting them
        // and letting the next save make the loss permanent.
        this.index = this.rebuildIndexFromDirs();
        if (this.index.length > 0) this.saveIndex();
        return;
      }
      const list = Array.isArray(raw) ? raw : (raw.mods as StoredMod[]);
      this.index = list.filter(
        (m): m is StoredMod =>
          !!m && typeof m === 'object' && !!m.manifest && typeof m.manifest.id === 'string' && ID_RE.test(m.manifest.id),
      );
      // Prune entries whose extracted dir disappeared.
      const before = this.index.length;
      this.index = this.index.filter((m) => {
        try {
          return fs.statSync(path.join(this.modsDir, m.manifest.id)).isDirectory();
        } catch {
          return false;
        }
      });
      if (this.index.length !== before) this.saveIndex();
    } catch {
      this.index = [];
    }
  }

  private rebuildIndexFromDirs(): StoredMod[] {
    const out: StoredMod[] = [];
    for (const name of fs.readdirSync(this.modsDir).sort()) {
      if (name === 'tmp' || !ID_RE.test(name)) continue;
      try {
        const dir = path.join(this.modsDir, name);
        if (!fs.statSync(dir).isDirectory()) continue;
        const validated = validateManifest(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')));
        if (!validated.ok || validated.manifest.id !== name) continue;
        let sizeBytes = 0;
        for (const rel of fs.readdirSync(dir, { recursive: true }) as string[]) {
          const st = fs.statSync(path.join(dir, rel));
          if (st.isFile()) sizeBytes += st.size;
        }
        out.push({
          manifest: validated.manifest,
          enabled: true,
          installedAt: Math.round(fs.statSync(dir).mtimeMs),
          source: 'file',
          sizeBytes,
        });
      } catch {
        /* skip dirs without a readable, valid manifest */
      }
    }
    return out;
  }

  private saveIndex(): void {
    try {
      this.ensureDirs();
      const tmp = `${this.indexPath()}.tmp-${process.pid}-${Date.now()}`;
      const payload: ModsIndex = { version: 1, mods: this.index };
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, this.indexPath());
    } catch {
      /* ignore persistence failure */
    }
  }

  private emitChanged(): void {
    const mods = this.list();
    try {
      this.onChanged?.(mods);
    } catch {
      /* ignore */
    }
    try {
      this.ctx.bus?.emit?.('mods:changed' as never, {} as never);
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle / listing                                                 */
  /* ------------------------------------------------------------------ */

  async init(): Promise<void> {
    try {
      this.ensureDirs();
      // Clean up stale temp files from interrupted installs/exports.
      try {
        const tmpDir = path.join(this.modsDir, 'tmp');
        for (const name of fs.readdirSync(tmpDir)) {
          try {
            fs.rmSync(path.join(tmpDir, name), { recursive: true, force: true });
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
      this.loadIndex();
    } catch {
      /* never throw from init */
    }
  }

  private builtins(): InstalledMod[] {
    return BUILTIN_MODS.map((m) => builtinInstalled(this.assetsDir, m));
  }

  list(): InstalledMod[] {
    this.loadIndex();
    const installed: InstalledMod[] = this.index.map((stored) => ({
      manifest: stored.manifest,
      dir: path.join(this.modsDir, stored.manifest.id),
      enabled: !!stored.enabled,
      installedAt: stored.installedAt,
      source: stored.source,
      sizeBytes: stored.sizeBytes,
    }));
    return [...this.builtins(), ...installed];
  }

  async getManifest(id: string): Promise<ModManifest | null> {
    const mod = this.list().find((m) => m.manifest.id === id);
    return mod ? mod.manifest : null;
  }

  /** Synchronous variant used internally (e.g. resolveSound). */
  getManifestSync(id: string): ModManifest | null {
    const mod = this.list().find((m) => m.manifest.id === id);
    return mod ? mod.manifest : null;
  }

  activeMod(): InstalledMod | null {
    const activeId = this.ctx.settings?.get?.().activeModId ?? null;
    const mods = this.list();
    // A disabled or vanished active mod behaves like "none": the renderer already
    // drops its theme, so its sounds/assets must not keep applying either.
    const active = activeId ? mods.find((m) => m.manifest.id === activeId && m.enabled) : undefined;
    if (active) return active;
    const defaultMod = BUILTIN_MODS.find((m) => m.id === 'feverdream-default') ?? BUILTIN_MODS[0];
    return defaultMod ? mods.find((m) => m.manifest.id === defaultMod.id) ?? null : null;
  }

  /* ------------------------------------------------------------------ */
  /* Install / uninstall                                                 */
  /* ------------------------------------------------------------------ */

  /** Moves a dir into tmp/ (cleared by init) so a half-finished delete never
   *  leaves something under modsDir that an index rebuild would revive. */
  private discardDir(dir: string): void {
    if (!fs.existsSync(dir)) return;
    const trash = path.join(this.modsDir, 'tmp', `trash-${randomUUID()}`);
    try {
      fs.renameSync(dir, trash);
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    }
    try {
      fs.rmSync(trash, { recursive: true, force: true });
    } catch {
      /* swept by the next init() */
    }
  }

  private extractToDir(id: string, entries: ValidatedEntry[]): string {
    const target = path.join(this.modsDir, id);
    // Extract into tmp/ and swap in only when complete: an interrupted install or
    // upgrade must leave the previous version (or nothing) under modsDir.
    const staging = path.resolve(this.modsDir, 'tmp', `install-${randomUUID()}`);
    fs.mkdirSync(staging, { recursive: true });
    try {
      for (const entry of entries) {
        const dest = path.resolve(staging, entry.name);
        if (dest !== staging && !dest.startsWith(staging + path.sep)) {
          throw new Error(`refusing to write outside mod dir: ${entry.name}`);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, entry.data);
      }
      this.discardDir(target);
      fs.renameSync(staging, target);
    } catch (err) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw err;
    }
    return target;
  }

  private installBuffer(buf: Buffer, source: 'file' | 'url'): ModImportResult {
    const validated = validateZipBuffer(buf);
    if (!validated.ok) return { ok: false, error: validated.error };
    const { manifest, entries, sizeBytes } = validated.mod;
    try {
      this.loadIndex();
      this.extractToDir(manifest.id, entries);
      const stored: StoredMod = {
        manifest,
        enabled: true,
        installedAt: Date.now(),
        source,
        sizeBytes,
      };
      const existingIdx = this.index.findIndex((m) => m.manifest.id === manifest.id);
      if (existingIdx >= 0) this.index[existingIdx] = stored;
      else this.index.push(stored);
      this.saveIndex();
      this.emitChanged();
      const mod = this.list().find((m) => m.manifest.id === manifest.id);
      return mod ? { ok: true, mod } : { ok: false, error: 'failed to finalize mod install' };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async installFile(filePath?: string, _windowId?: string): Promise<ModImportResult | null> {
    let chosen = filePath;
    if (!chosen) {
      try {
        const electron = (await import('electron')) as unknown as {
          dialog?: { showOpenDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePaths: string[] }> };
          BrowserWindow?: { getFocusedWindow: () => unknown };
        };
        if (!electron.dialog) return { ok: false, error: 'File dialog is unavailable' };
        const parent = electron.BrowserWindow?.getFocusedWindow?.();
        const result = parent
          ? await electron.dialog.showOpenDialog(parent, {
              title: 'Install FeverDream Mod',
              filters: [{ name: 'FeverDream Mod', extensions: ['fmod', 'zip'] }],
              properties: ['openFile'],
            })
          : await electron.dialog.showOpenDialog({
              title: 'Install FeverDream Mod',
              filters: [{ name: 'FeverDream Mod', extensions: ['fmod', 'zip'] }],
              properties: ['openFile'],
            });
        if (!result || result.canceled || !result.filePaths?.[0]) return null;
        chosen = result.filePaths[0];
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
    try {
      const stat = fs.statSync(chosen);
      if (!stat.isFile()) return { ok: false, error: 'not a file' };
      if (stat.size > MAX_ZIP_BYTES) return { ok: false, error: 'mod archive exceeds 15 MB' };
      const buf = fs.readFileSync(chosen);
      return this.installBuffer(buf, 'file');
    } catch (err) {
      return { ok: false, error: `unable to read mod file: ${(err as Error).message}` };
    }
  }

  async installUrl(url: string): Promise<ModImportResult> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, error: 'invalid URL' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'mods must be downloaded over https' };
    }
    // SSRF guard: refuse loopback, private, link-local and *.local hosts —
    // a mod URL must point at a public server, never the local machine or
    // cloud metadata endpoints.
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isPrivate =
      host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host === '::1' || host.startsWith('::ffff:') ||
      /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|12[0-7])\.)/.test(host) ||
      /^(fe80|fc00|fd00|ff)/.test(host) || host.includes(':');
    if (isPrivate) return { ok: false, error: 'mod URL must point at a public host' };
    const tmpFile = path.join(this.modsDir, 'tmp', `download-${randomUUID()}.fmod`);
    try {
      this.ensureDirs();
      let buf: Buffer;
      try {
        const res = await fetch(parsed.toString(), { signal: AbortSignal.timeout(30000) });
        if (!res.ok) return { ok: false, error: `download failed with HTTP ${res.status}` };
        const lengthHeader = res.headers?.get?.('content-length');
        if (lengthHeader && Number(lengthHeader) > MAX_ZIP_BYTES) {
          return { ok: false, error: 'mod archive exceeds 15 MB' };
        }
        const arrayBuf = await res.arrayBuffer();
        buf = Buffer.from(arrayBuf);
      } catch (err) {
        return { ok: false, error: `download failed: ${(err as Error).message}` };
      }
      if (buf.length > MAX_ZIP_BYTES) return { ok: false, error: 'mod archive exceeds 15 MB' };
      try {
        fs.writeFileSync(tmpFile, buf);
      } catch {
        /* temp copy failure is non-fatal — validate from memory */
      }
      const validated = validateZipBuffer(buf);
      if (!validated.ok) return { ok: false, error: validated.error };
      return this.installBuffer(buf, 'url');
    } finally {
      try {
        fs.rmSync(tmpFile, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  async uninstall(id: string): Promise<void> {
    // Reject path-traversal ids before touching the filesystem.
    if (typeof id !== 'string' || !ID_RE.test(id)) return;
    if (BUILTIN_MODS.some((m) => m.id === id)) return;
    this.loadIndex();
    try {
      this.discardDir(path.join(this.modsDir, id));
    } catch {
      /* ignore */
    }
    const idx = this.index.findIndex((m) => m.manifest.id === id);
    if (idx >= 0) {
      this.index.splice(idx, 1);
      this.saveIndex();
    }
    if (this.ctx.settings?.get?.().activeModId === id) {
      this.ctx.settings.set({ activeModId: null });
    }
    this.emitChanged();
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (BUILTIN_MODS.some((m) => m.id === id)) return;
    this.loadIndex();
    const stored = this.index.find((m) => m.manifest.id === id);
    if (!stored) return;
    stored.enabled = Boolean(enabled);
    this.saveIndex();
    this.emitChanged();
  }

  async activate(id: string | null): Promise<void> {
    if (id !== null) {
      const mod = this.list().find((m) => m.manifest.id === id);
      if (!mod) throw new Error(`Mod not found: ${id}`);
    }
    this.ctx.settings.set({ activeModId: id });
    this.emitChanged();
  }

  /* ------------------------------------------------------------------ */
  /* Export                                                              */
  /* ------------------------------------------------------------------ */

  async exportMod(id: string, dest?: string): Promise<string | null> {
    const mod = this.list().find((m) => m.manifest.id === id);
    if (!mod) return null;

    let target = dest;
    if (!target) {
      try {
        const electron = (await import('electron')) as unknown as {
          dialog?: { showSaveDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePath?: string }> };
          BrowserWindow?: { getFocusedWindow: () => unknown };
        };
        if (!electron.dialog) return null;
        const parent = electron.BrowserWindow?.getFocusedWindow?.();
        const options = {
          title: 'Export FeverDream Mod',
          defaultPath: `${mod.manifest.id}-${mod.manifest.version}.fmod`,
          filters: [{ name: 'FeverDream Mod', extensions: ['fmod'] }],
        };
        const result = parent
          ? await electron.dialog.showSaveDialog(parent, options)
          : await electron.dialog.showSaveDialog(options);
        if (!result || result.canceled || !result.filePath) return null;
        target = result.filePath;
      } catch {
        return null;
      }
    }

    try {
      const zip = new AdmZip();
      zip.addFile('manifest.json', Buffer.from(JSON.stringify(mod.manifest, null, 2), 'utf8'));
      if (mod.source !== 'builtin') {
        const dir = path.join(this.modsDir, id);
        const walk = (rel: string) => {
          const abs = path.join(dir, rel);
          for (const dirent of fs.readdirSync(abs, { withFileTypes: true })) {
            const childRel = rel ? `${rel}/${dirent.name}` : dirent.name;
            if (dirent.isDirectory()) walk(childRel);
            else if (dirent.isFile()) {
              if (childRel.toLowerCase() === 'manifest.json') continue;
              zip.addFile(childRel, fs.readFileSync(path.join(dir, childRel)));
            }
          }
        };
        if (fs.existsSync(dir)) walk('');
      }
      const out = path.resolve(target);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, zip.toBuffer());
      return out;
    } catch {
      return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Assets                                                              */
  /* ------------------------------------------------------------------ */

  private resolveModFile(modId: string, relativePath: string): string | null {
    if (typeof relativePath !== 'string' || !isSafeRelPath(relativePath)) return null;
    const dir = path.resolve(this.modsDir, modId);
    const abs = path.resolve(dir, relativePath);
    if (!abs.startsWith(dir + path.sep)) return null;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > MAX_TOTAL_BYTES) return null;
      return abs;
    } catch {
      return null;
    }
  }

  async readAsset(modId: string, relativePath: string): Promise<string | null> {
    if (typeof relativePath !== 'string' || !isSafeRelPath(relativePath)) return null;
    const normalized = normalizeEntryName(relativePath);

    const isBuiltin = BUILTIN_MODS.some((m) => m.id === modId);
    if (isBuiltin) {
      // Built-ins only expose the bundled UI sounds (audio/<name>.wav).
      if (!normalized.startsWith('audio/')) return null;
      const name = normalized.slice('audio/'.length);
      if (name.includes('/') || !/^[a-zA-Z0-9._-]+$/.test(name)) return null;
      const abs = path.resolve(this.assetsDir, 'audio', name);
      const audioDir = path.resolve(this.assetsDir, 'audio');
      if (!abs.startsWith(audioDir + path.sep)) return null;
      return this.readFileAsAsset(abs);
    }

    this.loadIndex();
    if (!this.index.some((m) => m.manifest.id === modId)) return null;
    const abs = this.resolveModFile(modId, normalized);
    if (!abs) return null;
    return this.readFileAsAsset(abs);
  }

  private readFileAsAsset(abs: string): string | null {
    try {
      const ext = extOf(abs);
      if (!ALLOWED_EXTENSIONS.has(ext)) return null;
      const data = fs.readFileSync(abs);
      if (TEXT_EXTENSIONS.has(ext)) return data.toString('utf8');
      const mime = BINARY_MIME[ext];
      if (!mime) return null;
      return `data:${mime};base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  }

  /**
   * Absolute path of a UI sound: active mod override first (manifest `sounds`
   * mapping, then `sounds/<name>.(wav|ogg|mp3)`), falling back to the built-in
   * assets under assetsDir/audio.
   */
  resolveSound(name: string): string | null {
    const clean = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) return null;
    try {
      const active = this.activeMod();
      if (active && active.source !== 'builtin' && active.source !== undefined) {
        const manifest = active.manifest;
        const mapped = manifest.sounds?.[clean as keyof ModSoundSet];
        if (mapped) {
          const abs = this.resolveModFile(manifest.id, mapped);
          if (abs) return abs;
        }
        for (const candidate of soundKeyToFileCandidates(clean)) {
          const abs = this.resolveModFile(manifest.id, `sounds/${candidate}`);
          if (abs) return abs;
        }
      }
    } catch {
      /* fall through to builtin */
    }
    const audioDir = path.resolve(this.assetsDir, 'audio');
    for (const candidate of soundKeyToFileCandidates(clean)) {
      const abs = path.resolve(audioDir, candidate);
      if (!abs.startsWith(audioDir + path.sep)) continue;
      try {
        if (fs.statSync(abs).isFile()) return abs;
      } catch {
        /* next */
      }
    }
    return null;
  }
}
