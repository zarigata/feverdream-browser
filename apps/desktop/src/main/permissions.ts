// Site permissions service: stored decisions in SQLite + pending request flow.
import { randomUUID } from 'node:crypto';
import type { AppContext, PermissionServiceContract } from './contracts';
import type { PermissionRecord } from '../shared/types';
import type { PermissionRequestPayload } from '../shared/ipc';

interface PermissionRow {
  origin: string;
  permission: string;
  decision: 'allow' | 'deny';
  updated_at: number;
}

interface PendingRequest {
  id: string;
  tabId: string | null;
  origin: string;
  permission: string;
  details?: string;
  resolve: (allow: boolean) => void;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
}

type PendingHandler = (req: PermissionRequestPayload, resolve: (allow: boolean) => void) => void;

const REQUEST_TIMEOUT_MS = 120_000;

export interface PermissionServiceOptions {
  onPending?: PendingHandler;
}

export class PermissionService implements PermissionServiceContract {
  private readonly ctx: AppContext;
  private readonly handlers = new Set<PendingHandler>();
  private readonly pending = new Map<string, PendingRequest>();

  constructor(ctx: AppContext, opts: PermissionServiceOptions = {}) {
    this.ctx = ctx;
    if (opts.onPending) this.handlers.add(opts.onPending);
  }

  private get db() {
    return this.ctx.db;
  }

  list(): PermissionRecord[] {
    const rows = this.db.all<PermissionRow>(
      'SELECT origin, permission, decision, updated_at FROM permissions ORDER BY origin ASC, permission ASC',
    );
    return rows.map((r) => ({
      origin: r.origin,
      permission: r.permission,
      decision: r.decision,
      updatedAt: r.updated_at,
    }));
  }

  set(origin: string, permission: string, decision: 'allow' | 'deny' | 'ask'): void {
    if (decision === 'ask') {
      this.db.run('DELETE FROM permissions WHERE origin = ? AND permission = ?', origin, permission);
      return;
    }
    this.db.run(
      `INSERT INTO permissions (origin, permission, decision, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(origin, permission) DO UPDATE SET decision = excluded.decision, updated_at = excluded.updated_at`,
      origin,
      permission,
      decision,
      Date.now(),
    );
  }

  clear(origin?: string): void {
    if (origin) {
      this.db.run('DELETE FROM permissions WHERE origin = ?', origin);
    } else {
      this.db.run('DELETE FROM permissions');
    }
  }

  check(origin: string, permission: string): 'allow' | 'deny' | 'ask' {
    const row = this.db.get<{ decision: 'allow' | 'deny' }>(
      'SELECT decision FROM permissions WHERE origin = ? AND permission = ?',
      origin,
      permission,
    );
    return row ? row.decision : 'ask';
  }

  request(tabId: string | null, origin: string, permission: string, details?: string): Promise<boolean> {
    const stored = this.check(origin, permission);
    if (stored === 'allow') return Promise.resolve(true);
    if (stored === 'deny') return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      const id = randomUUID();
      const entry: PendingRequest = {
        id,
        tabId,
        origin,
        permission,
        details,
        resolve,
        settled: false,
      };
      entry.timer = setTimeout(() => {
        this.settle(id, false, 'deny', false);
      }, REQUEST_TIMEOUT_MS);
      // Let the process exit without waiting on a pending prompt.
      if (entry.timer && typeof (entry.timer as { unref?: () => void }).unref === 'function') {
        (entry.timer as { unref: () => void }).unref();
      }
      this.pending.set(id, entry);

      const payload: PermissionRequestPayload = { id, tabId, origin, permission };
      if (details !== undefined) payload.details = details;
      const resolveOnce = (allow: boolean) => {
        if (!entry.settled) this.settle(id, allow, allow ? 'allow' : 'deny', false);
      };
      for (const handler of [...this.handlers]) {
        try {
          handler(payload, resolveOnce);
        } catch (err) {
          console.error('[permissions] onPending handler failed', err);
        }
      }
    });
  }

  respond(id: string, decision: 'allow' | 'deny', remember: boolean): void {
    this.settle(id, decision === 'allow', decision, remember);
  }

  private settle(id: string, allow: boolean, decision: 'allow' | 'deny', remember: boolean): void {
    const entry = this.pending.get(id);
    if (!entry || entry.settled) return;
    entry.settled = true;
    if (entry.timer) clearTimeout(entry.timer);
    this.pending.delete(id);
    if (remember) {
      this.set(entry.origin, entry.permission, decision);
      try {
        this.ctx.bus?.emit('permissions:decided', {
          origin: entry.origin,
          permission: entry.permission,
          decision,
        });
      } catch {
        /* bus is optional in tests */
      }
    }
    entry.resolve(allow);
  }

  onPending(cb: PendingHandler): void {
    this.handlers.add(cb);
  }
}
