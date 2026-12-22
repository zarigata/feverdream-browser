// Typed JSON persistence helpers for small state files (settings, shields
// overrides, permissions, window state). Large/relational data lives in SQLite.
import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger';

export class StateFile<T extends object> {
  private value: T;
  private loaded = false;

  constructor(
    private readonly filePath: string,
    private readonly defaults: T,
    private readonly migrate?: (raw: unknown) => Partial<T> | null,
  ) {
    this.value = { ...defaults };
  }

  load(): T {
    if (this.loaded) return this.value;
    this.loaded = true;
    // Reap orphaned tmp files from writes interrupted by a crash (persist
    // writes to a unique tmp then renames; an orphan means rename never ran).
    try {
      const prefix = `${path.basename(this.filePath)}.tmp-`;
      for (const entry of fs.readdirSync(path.dirname(this.filePath))) {
        if (entry.startsWith(prefix)) {
          try { fs.rmSync(path.join(path.dirname(this.filePath), entry), { force: true }); } catch { /* ignore */ }
        }
      }
    } catch { /* directory may not exist yet */ }
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, '')) as unknown;
        // Non-object saves (array/scalar from a corrupt or hostile write) must
        // never spread into state — keep defaults instead.
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return this.value;
        const migrated = this.migrate ? this.migrate(raw) : (raw as Partial<T>);
        if (migrated && typeof migrated === 'object' && !Array.isArray(migrated)) {
          this.value = { ...this.defaults, ...migrated };
        }
      }
    } catch (err) {
      log.warn(`failed to read ${path.basename(this.filePath)}:`, (err as Error).message);
      // The next write replaces the file, so keep the unreadable copy for recovery.
      // The oldest backup is the likeliest to hold real user data: never overwrite it.
      const slots = [`${this.filePath}.corrupt`, `${this.filePath}.corrupt.1`, `${this.filePath}.corrupt.2`];
      const slot = slots.find((p) => !fs.existsSync(p)) ?? slots[slots.length - 1];
      let saved = false;
      try { fs.copyFileSync(this.filePath, slot); saved = true; } catch { /* unreadable or not a file */ }
      this.value = { ...this.defaults };
      // Heal once the bytes are safe, or every launch re-quarantines the same file.
      if (saved) this.persist();
    }
    return this.value;
  }

  get(): T {
    return this.load();
  }

  set(next: T): void {
    this.loaded = true;
    this.value = next;
    this.persist();
  }

  update(fn: (draft: T) => T | void): T {
    const current = this.load();
    const draft = structuredClone(current);
    const returned = fn(draft);
    this.value = (returned ?? draft) as T;
    this.persist();
    return this.value;
  }

  private persist(): void {
    let tmp = '';
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      tmp = `${this.filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      fs.writeFileSync(tmp, JSON.stringify(this.value, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      if (tmp) try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      log.error(`failed to write ${path.basename(this.filePath)}:`, (err as Error).message);
    }
  }
}
