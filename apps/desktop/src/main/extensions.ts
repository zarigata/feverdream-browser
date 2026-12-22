// Chrome extension support on top of Electron's built-in extension system
// (`session.extensions`). Extensions are stored unpacked under
// <userData>/extensions/<id>/ and re-loaded into the browsing session at
// every launch (Electron does not persist loaded extensions).
import fs from 'node:fs';
import path from 'node:path';
import { StateFile } from './state';
import { log } from './logger';
import {
  MAX_PACKAGE_BYTES, MAX_PACKAGE_ENTRIES, MAX_UNPACKED_BYTES, isValidExtensionDirId, localExtensionId, localizeMessage, parseWebStoreId,
  planExtraction, unwrapCrx, validateExtensionManifest, webStoreDownloadUrl,
  type ExtensionManifestInfo,
} from './extension-package';
import type { InstalledExtension, ExtensionInstallResult } from '../shared/types';

/** The slice of Electron's Session the service needs (fakeable in tests). */
export interface ExtensionSessionLike {
  extensions?: {
    loadExtension(dir: string, opts?: { allowFileAccess?: boolean }): Promise<{ id: string }>;
    removeExtension(id: string): void;
  };
  loadExtension?(dir: string, opts?: { allowFileAccess?: boolean }): Promise<{ id: string }>;
  removeExtension?(id: string): void;
}

interface StoredExtension {
  id: string;
  enabled: boolean;
  source: InstalledExtension['source'];
  installedAt: number;
}

interface Index {
  version: 1;
  extensions: StoredExtension[];
}

export interface ExtensionsServiceOptions {
  dir: string;
  getSession: () => ExtensionSessionLike;
  chromeVersion: string;
  fetchImpl?: typeof fetch;
  /** Package size cap; defaults to MAX_PACKAGE_BYTES. */
  maxPackageBytes?: number;
  /** Unpacked size cap for folder installs; defaults to MAX_UNPACKED_BYTES. */
  maxUnpackedBytes?: number;
  onChanged?: (list: InstalledExtension[]) => void;
}

export class ExtensionsService {
  private readonly dir: string;
  private readonly state: StateFile<Index>;
  /** Our directory id -> Electron runtime extension id. */
  private readonly loaded = new Map<string, string>();
  /** Mutations run one at a time: a slow load must not finish after a later disable/remove. */
  private queue: Promise<unknown> = Promise.resolve();

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
  private readonly errors = new Map<string, string>();

  constructor(private readonly opts: ExtensionsServiceOptions) {
    this.dir = opts.dir;
    this.state = new StateFile<Index>(path.join(opts.dir, 'extensions.json'), { version: 1, extensions: [] }, (raw) => {
      const list = (raw as Partial<Index>)?.extensions;
      if (!Array.isArray(list)) return null;
      const seen = new Set<string>();
      const extensions = list.filter((e): e is StoredExtension => {
        if (!e || typeof e !== 'object' || !isValidExtensionDirId(e.id) || seen.has(e.id)) return false;
        seen.add(e.id);
        return true;
      }).map((e): StoredExtension => ({
        id: e.id,
        enabled: e.enabled !== false,
        source: e.source === 'webstore' || e.source === 'folder' ? e.source : 'file',
        installedAt: typeof e.installedAt === 'number' ? e.installedAt : 0,
      }));
      return { version: 1 as const, extensions };
    });
  }

  async init(): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true });
    this.reapStaging();
    // Drop index entries whose folder vanished (manual deletion). An unreadable
    // manifest may be transient (filesystem hiccup), so those entries stay
    // indexed but are skipped until the manifest reads again.
    const all = this.state.get().extensions;
    const present = all.filter((e) => fs.existsSync(path.join(this.dir, e.id)));
    // Folders the index doesn't know (lost or corrupt extensions.json) come
    // back disabled, so nothing starts running without the user's say-so.
    const known = new Set(present.map((e) => e.id));
    for (const d of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!d.isDirectory() || known.has(d.name) || !isValidExtensionDirId(d.name) || this.readManifest(d.name) === null) continue;
      const installedAt = Math.round(fs.statSync(path.join(this.dir, d.name)).mtimeMs);
      present.push({ id: d.name, enabled: false, source: d.name.startsWith('local-') ? 'file' : 'webstore', installedAt });
    }
    if (present.length !== all.length || present.some((e, i) => e !== all[i])) this.state.set({ version: 1, extensions: present });
    for (const e of present) if (e.enabled && this.readManifest(e.id) !== null) await this.load(e.id);
  }

  list(): InstalledExtension[] {
    return this.state.get().extensions.flatMap((e) => {
      const info = this.readManifest(e.id);
      if (!info) return [];
      const electronId = this.loaded.get(e.id) ?? null;
      return [{
        id: e.id,
        name: info.name,
        version: info.version,
        description: info.description,
        enabled: e.enabled,
        source: e.source,
        installedAt: e.installedAt,
        hasPopup: info.popup !== null,
        icon: this.iconDataUrl(e.id, info),
        running: electronId !== null,
        error: this.errors.get(e.id) ?? null,
      }];
    });
  }

  async installFromWebStore(input: string): Promise<ExtensionInstallResult> {
    const storeId = parseWebStoreId(input);
    if (!storeId) return { ok: false, error: 'Enter a Chrome Web Store link or a 32-letter extension id' };
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    let buf: Buffer;
    try {
      const res = await fetchImpl(webStoreDownloadUrl(storeId, this.opts.chromeVersion), { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
      if (!res.ok) return { ok: false, error: `Web Store download failed (HTTP ${res.status})` };
      // CRX signatures are not verified, so the transport must stay authenticated end to end.
      if (res.url && !res.url.startsWith('https://')) return { ok: false, error: 'Web Store download was redirected off https' };
      const max = this.maxPackageBytes();
      if (Number(res.headers.get('content-length') ?? 0) > max) return { ok: false, error: 'extension package exceeds 100 MB' };
      // Chunked responses carry no length, so the cap is enforced while streaming.
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          total += r.value.byteLength;
          if (total > max) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, error: 'extension package exceeds 100 MB' };
          }
          chunks.push(r.value);
        }
      }
      buf = Buffer.concat(chunks);
    } catch (err) {
      return { ok: false, error: `Web Store download failed: ${(err as Error).message}` };
    }
    if (buf.length === 0) return { ok: false, error: 'Extension not available from the Web Store (it may be removed or region-locked)' };
    return this.serial(() => this.installPackage(buf, 'webstore', storeId));
  }

  installFromFile(file: string): Promise<ExtensionInstallResult> {
    return this.serial(() => this.installFromFileNow(file));
  }

  private async installFromFileNow(file: string): Promise<ExtensionInstallResult> {
    let buf: Buffer;
    try {
      const stat = fs.statSync(file);
      if (stat.size > this.maxPackageBytes()) return { ok: false, error: 'extension package exceeds 100 MB' };
      buf = fs.readFileSync(file);
    } catch (err) {
      return { ok: false, error: `unable to read file: ${(err as Error).message}` };
    }
    return this.installPackage(buf, 'file', null);
  }

  installFromFolder(folder: string): Promise<ExtensionInstallResult> {
    return this.serial(() => this.installFromFolderNow(folder));
  }

  private async installFromFolderNow(folder: string): Promise<ExtensionInstallResult> {
    let raw: unknown;
    try {
      const manifestPath = path.join(folder, 'manifest.json');
      if (!fs.lstatSync(manifestPath).isFile()) throw new Error('not a regular file');
      raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      return { ok: false, error: 'the folder has no readable manifest.json' };
    }
    const manifest = validateExtensionManifest(raw);
    if (!manifest.ok) return manifest;
    const id = localExtensionId(manifest.value.name);
    const staging = this.stagingDir(id);
    try {
      this.copyRegularFiles(folder, staging);
    } catch (err) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { ok: false, error: `copy failed: ${(err as Error).message}` };
    }
    return this.commit(id, staging, 'folder');
  }

  remove(id: string): Promise<void> {
    return this.serial(() => this.removeNow(id));
  }

  private async removeNow(id: string): Promise<void> {
    if (!isValidExtensionDirId(id)) return;
    this.unload(id);
    this.state.update((s) => ({ version: 1, extensions: s.extensions.filter((e) => e.id !== id) }));
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
    this.errors.delete(id);
    this.emit();
  }

  setEnabled(id: string, enabled: boolean): Promise<void> {
    return this.serial(() => this.setEnabledNow(id, enabled));
  }

  private async setEnabledNow(id: string, enabled: boolean): Promise<void> {
    const entry = this.state.get().extensions.find((e) => e.id === id);
    if (!entry || entry.enabled === enabled) return;
    this.state.update((s) => ({ version: 1, extensions: s.extensions.map((e) => (e.id === id ? { ...e, enabled } : e)) }));
    if (enabled) await this.load(id);
    else this.unload(id);
    this.emit();
  }

  /** chrome-extension:// URL of the toolbar popup, when the extension is running and has one. */
  popupUrl(id: string): string | null {
    const electronId = this.loaded.get(id);
    const info = this.readManifest(id);
    if (!electronId || !info?.popup) return null;
    return `chrome-extension://${electronId}/${info.popup}`;
  }

  /* ------------------------------ internals ----------------------------- */

  private async installPackage(buf: Buffer, source: InstalledExtension['source'], storeId: string | null): Promise<ExtensionInstallResult> {
    const zip = unwrapCrx(buf);
    if (!zip.ok) return zip;
    const plan = planExtraction(zip.value);
    if (!plan.ok) return plan;
    const manifest = validateExtensionManifest(plan.value.manifestRaw);
    if (!manifest.ok) return manifest;
    const id = storeId ?? localExtensionId(manifest.value.name);
    const staging = this.stagingDir(id);
    try {
      for (const f of plan.value.files) {
        const target = path.join(staging, f.name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, f.data);
      }
    } catch (err) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { ok: false, error: `extraction failed: ${(err as Error).message}` };
    }
    return this.commit(id, staging, source);
  }

  /** Swaps a fully written staging dir into place, so a failed update never breaks the installed copy. */
  private async commit(id: string, staging: string, source: InstalledExtension['source']): Promise<ExtensionInstallResult> {
    const final = path.join(this.dir, id);
    const backup = `${final}.old-${Date.now()}`;
    this.unload(id);
    try {
      if (fs.existsSync(final)) fs.renameSync(final, backup);
      fs.renameSync(staging, final);
    } catch (err) {
      fs.rmSync(staging, { recursive: true, force: true });
      if (fs.existsSync(backup) && !fs.existsSync(final)) fs.renameSync(backup, final);
      return { ok: false, error: `install failed: ${(err as Error).message}` };
    }
    fs.rmSync(backup, { recursive: true, force: true });
    const previous = this.state.get().extensions.find((e) => e.id === id);
    const entry: StoredExtension = { id, enabled: previous?.enabled ?? true, source, installedAt: Date.now() };
    this.state.update((s) => ({ version: 1, extensions: [...s.extensions.filter((e) => e.id !== id), entry] }));
    if (entry.enabled) await this.load(id);
    this.emit();
    const installed = this.list().find((e) => e.id === id);
    return installed ? { ok: true, extension: installed } : { ok: false, error: 'installed extension could not be read back' };
  }

  private async load(id: string): Promise<void> {
    const ses = this.opts.getSession();
    const loader = ses.extensions?.loadExtension.bind(ses.extensions) ?? ses.loadExtension?.bind(ses);
    if (!loader) {
      this.errors.set(id, 'this Electron build has no extension support');
      return;
    }
    try {
      const ext = await loader(path.join(this.dir, id), { allowFileAccess: false });
      this.loaded.set(id, ext.id);
      this.errors.delete(id);
    } catch (err) {
      const message = (err as Error).message;
      this.errors.set(id, message);
      log.warn(`extension ${id} failed to load:`, message);
    }
  }

  private unload(id: string): void {
    const electronId = this.loaded.get(id);
    if (!electronId) return;
    const ses = this.opts.getSession();
    try {
      if (ses.extensions) ses.extensions.removeExtension(electronId);
      else ses.removeExtension?.(electronId);
    } catch (err) {
      log.warn(`extension ${id} failed to unload:`, (err as Error).message);
    }
    this.loaded.delete(id);
  }

  private readManifest(id: string): ExtensionManifestInfo | null {
    const root = path.join(this.dir, id);
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
      const v = validateExtensionManifest(raw);
      if (!v.ok) return null;
      const info = v.value;
      if (info.defaultLocale && (info.name.startsWith('__MSG_') || info.description.startsWith('__MSG_'))) {
        try {
          const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales', info.defaultLocale, 'messages.json'), 'utf8').replace(/^\uFEFF/, ''));
          return { ...info, name: localizeMessage(info.name, messages), description: localizeMessage(info.description, messages) };
        } catch {
          /* fall back to raw keys */
        }
      }
      return info;
    } catch {
      return null;
    }
  }

  private iconDataUrl(id: string, info: ExtensionManifestInfo): string | null {
    const sizes = Object.keys(info.icons).map(Number).sort((a, b) => a - b);
    const pick = sizes.find((s) => s >= 32) ?? sizes[sizes.length - 1];
    if (pick === undefined) return null;
    const rel = info.icons[String(pick)];
    const mime = rel.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : rel.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/png';
    try {
      const data = fs.readFileSync(path.join(this.dir, id, rel));
      return data.length <= 512 * 1024 ? `data:${mime};base64,${data.toString('base64')}` : null;
    } catch {
      return null;
    }
  }

  private stagingDir(id: string): string {
    const staging = path.join(this.dir, `.staging-${id}-${process.pid}-${Date.now()}`);
    fs.mkdirSync(staging, { recursive: true });
    return staging;
  }

  /**
   * Copies only regular files and directories: symlinks could expose files
   * outside the folder through chrome-extension:// URLs, or loop forever.
   */
  private copyRegularFiles(from: string, to: string): void {
    const limit = this.opts.maxUnpackedBytes ?? MAX_UNPACKED_BYTES;
    let bytes = 0;
    let entries = 0;
    const walk = (src: string, dst: string) => {
      for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        if (e.name.startsWith('._')) continue;
        const s = path.join(src, e.name);
        const d = path.join(dst, e.name);
        if (e.isDirectory()) {
          fs.mkdirSync(d);
          walk(s, d);
        } else if (e.isFile()) {
          bytes += fs.statSync(s).size;
          if (++entries > MAX_PACKAGE_ENTRIES) throw new Error(`too many files (over ${MAX_PACKAGE_ENTRIES})`);
          if (bytes > limit) throw new Error(`folder too large (over ${Math.round(limit / 1048576)} MB)`);
          fs.copyFileSync(s, d);
        }
      }
    };
    walk(from, to);
  }

  private maxPackageBytes(): number {
    return this.opts.maxPackageBytes ?? MAX_PACKAGE_BYTES;
  }

  private reapStaging(): void {
    // Newest backup first: a crash between "live -> backup" and "staging -> live"
    // leaves only the backup, which must be restored rather than reaped.
    const names = fs.readdirSync(this.dir).sort((a, b) => Number(b.match(/\.old-(\d+)$/)?.[1] ?? 0) - Number(a.match(/\.old-(\d+)$/)?.[1] ?? 0));
    for (const name of names) {
      const full = path.join(this.dir, name);
      const backupOf = name.match(/^(.+)\.old-\d+$/)?.[1];
      if (backupOf && isValidExtensionDirId(backupOf) && !fs.existsSync(path.join(this.dir, backupOf))) fs.renameSync(full, path.join(this.dir, backupOf));
      else if (name.startsWith('.staging-') || backupOf) fs.rmSync(full, { recursive: true, force: true });
    }
  }

  private emit(): void {
    this.opts.onChanged?.(this.list());
  }
}
