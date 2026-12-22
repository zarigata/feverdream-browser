// Importer: detects Chrome / Brave / Edge / Chromium profiles and imports
// bookmarks + history into FeverDream's repositories.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppContext, ImporterContract } from './contracts';
import type { ImportSummary } from '../shared/types';
import type { DetectedBrowser } from '../shared/ipc';

interface BrowserDef {
  key: string;
  name: string;
  /** Relative profile parent dirs per platform. */
  locations: Partial<Record<NodeJS.Platform, string[]>>;
}

const BROWSER_DEFS: BrowserDef[] = [
  {
    key: 'chrome',
    name: 'Google Chrome',
    locations: {
      darwin: ['Library/Application Support/Google/Chrome'],
      linux: ['.config/google-chrome', '.config/google-chrome-beta', '.config/google-chrome-unstable'],
      win32: ['AppData/Local/Google/Chrome/User Data'],
    },
  },
  {
    key: 'brave',
    name: 'Brave',
    locations: {
      darwin: ['Library/Application Support/BraveSoftware/Brave-Browser'],
      linux: ['.config/BraveSoftware/Brave-Browser'],
      win32: ['AppData/Local/BraveSoftware/Brave-Browser/User Data'],
    },
  },
  {
    key: 'edge',
    name: 'Microsoft Edge',
    locations: {
      darwin: ['Library/Application Support/Microsoft Edge'],
      linux: ['.config/microsoft-edge', '.config/microsoft-edge-beta'],
      win32: ['AppData/Local/Microsoft/Edge/User Data'],
    },
  },
  {
    key: 'chromium',
    name: 'Chromium',
    locations: {
      darwin: ['Library/Application Support/Chromium'],
      linux: ['.config/chromium'],
      win32: ['AppData/Local/Chromium/User Data'],
    },
  },
];

// Chrome stores timestamps as microseconds since 1601-01-01 UTC.
const CHROME_EPOCH_OFFSET_MS = 11644473600000;

function toNumber(value: number | bigint | null | undefined): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  return 0;
}

function chromeTimeToUnixMs(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return Date.now();
  return Math.floor(value / 1000 - CHROME_EPOCH_OFFSET_MS);
}

function profileDisplayName(profileDir: string): string {
  if (profileDir === 'Default') return 'Default';
  if (/^Profile \d+$/i.test(profileDir)) return profileDir;
  return profileDir;
}

interface ChromeBookmarkNode {
  type?: string;
  name?: string;
  url?: string;
  children?: ChromeBookmarkNode[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isBookmarkNode(value: unknown): value is ChromeBookmarkNode {
  return isRecord(value);
}

interface ChromeBookmarksFile {
  roots?: Record<string, ChromeBookmarkNode>;
  version?: number;
}

interface HistoryRow {
  url: string;
  title: string | null;
  last_visit_time: number | bigint;
  visit_count: number | bigint;
}

interface DetectedInternal extends DetectedBrowser {
  browserKey: string;
  profilePath: string;
}

export interface ImporterOptions {
  homeDir?: string;
  platform?: NodeJS.Platform;
  downloadsDir?: string;
}

export class Importer implements ImporterContract {
  private readonly ctx: AppContext;
  private readonly homeDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly downloadsDir?: string;
  private lastDetected: DetectedInternal[] | null = null;

  constructor(ctx: AppContext, opts: ImporterOptions = {}) {
    this.ctx = ctx;
    this.homeDir = opts.homeDir ?? os.homedir();
    this.platform = opts.platform ?? process.platform;
    this.downloadsDir = opts.downloadsDir;
  }

  async detect(): Promise<DetectedBrowser[]> {
    const detected: DetectedInternal[] = [];
    for (const def of BROWSER_DEFS) {
      const roots = def.locations[this.platform] ?? [];
      for (const rel of roots) {
        const rootDir = path.join(this.homeDir, rel);
        if (!fs.existsSync(rootDir)) continue;
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(rootDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const profilePath = path.join(rootDir, entry.name);
          if (!this.looksLikeProfile(profilePath)) continue;
          const profileName = profileDisplayName(entry.name);
          const id = `${def.key}:${profilePath}`;
          detected.push({
            id,
            name: `${def.name} (${profileName})`,
            path: profilePath,
            profiles: [{ id: entry.name, name: profileName }],
            browserKey: def.key,
            profilePath,
          });
        }
      }
    }
    this.lastDetected = detected;
    return detected.map(({ id, name, path: p, profiles }) => ({ id, name, path: p, profiles }));
  }

  private looksLikeProfile(profilePath: string): boolean {
    try {
      return (
        fs.existsSync(path.join(profilePath, 'Bookmarks')) ||
        fs.existsSync(path.join(profilePath, 'History'))
      );
    } catch {
      return false;
    }
  }

  async run(
    browserId: string,
    opts: { passwords: boolean; bookmarks: boolean; history: boolean },
  ): Promise<ImportSummary> {
    const summary: ImportSummary = { passwords: 0, bookmarks: 0, history: 0, settings: 0, skipped: 0, errors: [] };
    const entries = this.lastDetected ?? (await this.detectInternal());
    const match = entries.find((e) => e.id === browserId);
    if (!match) {
      summary.errors.push(`Could not find browser profile: ${browserId}`);
      return summary;
    }
    const profilePath = match.profilePath;

    if (opts.bookmarks) {
      this.importBookmarks(profilePath, summary);
    }
    if (opts.history) {
      this.importHistory(profilePath, summary);
    }
    if (opts.passwords) {
      summary.errors.push(
        'Passwords cannot be imported directly from the browser database. Export your passwords to a CSV file and use Vault → Import CSV.',
      );
    }
    return summary;
  }

  private async detectInternal(): Promise<DetectedInternal[]> {
    await this.detect();
    return this.lastDetected ?? [];
  }

  private importBookmarks(profilePath: string, summary: ImportSummary): void {
    const file = path.join(profilePath, 'Bookmarks');
    if (!fs.existsSync(file)) {
      summary.errors.push('Bookmarks file not found in the selected profile.');
      return;
    }
    let parsed: ChromeBookmarksFile;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ChromeBookmarksFile;
    } catch (err) {
      summary.errors.push(`Failed to parse bookmarks: ${(err as Error).message}`);
      return;
    }
    if (!isRecord(parsed) || !isRecord(parsed.roots)) {
      summary.errors.push('Failed to parse bookmarks: unexpected Bookmarks file format');
      return;
    }
    const roots = parsed.roots;
    for (const key of ['bookmark_bar', 'other', 'synced']) {
      const rootRaw = roots[key];
      if (rootRaw === undefined) continue;
      if (!isBookmarkNode(rootRaw)) {
        summary.errors.push(`Failed to parse bookmarks root ${key}: invalid format`);
        continue;
      }
      const children = rootRaw.children;
      if (children !== undefined && !Array.isArray(children)) {
        summary.errors.push(`Failed to parse bookmarks root ${key}: children must be an array`);
        continue;
      }
      const rootName = rootRaw.name && rootRaw.name !== key ? rootRaw.name : null;
      for (const child of children ?? []) {
        if (!isBookmarkNode(child)) continue;
        if (child.type === 'folder') {
          this.walkFolder(child, child.name ?? rootName, summary);
        } else {
          this.importUrlNode(child, rootName, summary);
        }
      }
    }
  }

  // Iterative pre-order walk (same order as recursion): a hostile Bookmarks
  // file can nest folders deeper than the call stack.
  private walkFolder(root: ChromeBookmarkNode, rootFolder: string | null, summary: ImportSummary): void {
    const stack: { node: ChromeBookmarkNode; folder: string | null }[] = [];
    const pushChildren = (node: ChromeBookmarkNode, folder: string | null) => {
      if (!Array.isArray(node.children)) return;
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i];
        if (isBookmarkNode(child)) stack.push({ node: child, folder });
      }
    };
    pushChildren(root, rootFolder);
    while (stack.length) {
      const { node, folder } = stack.pop()!;
      if (node.type === 'folder') pushChildren(node, node.name ?? folder);
      else this.importUrlNode(node, folder, summary);
    }
  }

  private importUrlNode(node: ChromeBookmarkNode, folder: string | null, summary: ImportSummary): void {
    if (node.type !== 'url' || !node.url) {
      if (node.type === 'url') summary.skipped++;
      return;
    }
    const url = node.url;
    if (!/^https?:\/\//i.test(url)) {
      summary.skipped++;
      return;
    }
    try {
      if (this.ctx.bookmarks.findByUrl(url)) {
        summary.skipped++;
        return;
      }
      this.ctx.bookmarks.add({
        url,
        title: node.name ?? url,
        folder,
        favicon: null,
      });
      summary.bookmarks++;
    } catch (err) {
      summary.errors.push(`Failed to import bookmark ${url}: ${(err as Error).message}`);
    }
  }

  private importHistory(profilePath: string, summary: ImportSummary): void {
    const source = path.join(profilePath, 'History');
    if (!fs.existsSync(source)) {
      summary.errors.push('History database not found in the selected profile.');
      return;
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'feverdream-import-'));
    const tmpFile = path.join(tmpDir, 'History');
    try {
      fs.copyFileSync(source, tmpFile);
      // Chrome timestamps exceed Number.MAX_SAFE_INTEGER as raw microseconds;
      // read them as BigInt so node:sqlite does not throw on conversion.
      const db = new DatabaseSync(tmpFile, { readBigInts: true });
      try {
        const rows = db
          .prepare('SELECT url, title, last_visit_time, visit_count FROM urls ORDER BY last_visit_time DESC')
          .all() as unknown as HistoryRow[];
        // Snapshot existing URLs so re-running an import is idempotent.
        const existingUrls = new Set(this.ctx.history.all().map((entry) => entry.url));
        for (const row of rows) {
          if (!row?.url) continue;
          if (!/^https?:\/\//i.test(row.url)) {
            summary.skipped++;
            continue;
          }
          try {
            new URL(row.url);
          } catch {
            summary.skipped++;
            continue;
          }
          if (existingUrls.has(row.url)) {
            summary.skipped++;
            continue;
          }
          const visitCount = Math.max(1, Number(row.visit_count) || 1);
          const lastVisit = chromeTimeToUnixMs(toNumber(row.last_visit_time));
          try {
            this.ctx.history.add({
              url: row.url,
              title: row.title ?? '',
              transition: 'link',
            });
            existingUrls.add(row.url);
            // Preserve the original timestamp/count where the repository exposes its DB.
            const dbHandle = this.ctx.history as unknown as {
              applyImportedTimestamp?: (url: string, visitedAt: number, visitCount: number) => void;
            };
            dbHandle.applyImportedTimestamp?.(row.url, lastVisit, visitCount);
            summary.history++;
          } catch (err) {
            summary.errors.push(`Failed to import history ${row.url}: ${(err as Error).message}`);
          }
        }
      } finally {
        db.close();
      }
    } catch (err) {
      summary.errors.push(`Failed to read history database: ${(err as Error).message}`);
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* ignore cleanup errors */
      }
    }
  }
}
