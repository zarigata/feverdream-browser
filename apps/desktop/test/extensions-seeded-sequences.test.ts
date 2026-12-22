import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService, type ExtensionSessionLike } from '../src/main/extensions';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Op = { k: 'install'; name: string; ver: string } | { k: 'remove'; name: string } | { k: 'enable'; name: string; on: boolean } | { k: 'restart' };
const NAMES = ['Alpha', 'Beta', 'Gamma'];
const idOf = (n: string) => `local-${n.toLowerCase()}`;

let root: string;
beforeEach(() => void (root = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extseq-'))));
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** Runs ops against a fresh profile; returns observable state and checks invariants after every op. */
async function run(ops: Op[], tag: string) {
  const dir = path.join(root, tag);
  fs.mkdirSync(dir);
  let loaded = new Map<string, string>();
  const session = (): ExtensionSessionLike => ({
    extensions: {
      loadExtension: async (p: string) => {
        const id = `e-${path.basename(p)}`;
        loaded.set(id, p);
        return { id };
      },
      removeExtension: (id: string) => void loaded.delete(id),
    },
  });
  const mk = () => new ExtensionsService({ dir: path.join(dir, 'ext'), getSession: session, chromeVersion: '156.0.0.0' });
  let svc = mk();
  await svc.init();
  // Model: id -> { version, enabled }
  const model = new Map<string, { version: string; enabled: boolean }>();
  let n = 0;
  for (const op of ops) {
    if (op.k === 'install') {
      const z = new AdmZip();
      z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: op.name, version: op.ver })));
      const f = path.join(dir, `p${n++}.zip`);
      fs.writeFileSync(f, z.toBuffer());
      const r = await svc.installFromFile(f);
      expect(r.ok).toBe(true);
      model.set(idOf(op.name), { version: op.ver, enabled: model.get(idOf(op.name))?.enabled ?? true });
    } else if (op.k === 'remove') {
      await svc.remove(idOf(op.name));
      model.delete(idOf(op.name));
    } else if (op.k === 'enable') {
      await svc.setEnabled(idOf(op.name), op.on);
      const m = model.get(idOf(op.name));
      if (m) m.enabled = op.on;
    } else {
      loaded = new Map();
      svc = mk();
      await svc.init();
    }
    const state = Object.fromEntries(svc.list().map((e) => [e.id, { version: e.version, enabled: e.enabled, running: e.running }]));
    const expected = Object.fromEntries([...model].map(([id, m]) => [id, { ...m, running: m.enabled }]));
    expect(state, `${tag} after ${JSON.stringify(op)}`).toEqual(expected);
    // Session invariant: exactly the enabled extensions are loaded, once each.
    expect([...loaded.values()].map((p) => path.basename(p)).sort()).toEqual([...model].filter(([, m]) => m.enabled).map(([id]) => id).sort());
    expect(fs.readdirSync(path.join(dir, 'ext')).filter((x) => x.startsWith('.staging-') || x.includes('.old-'))).toEqual([]);
  }
  return Object.fromEntries(svc.list().map((e) => [e.id, [e.version, e.enabled, e.running]]).sort());
}

function genOps(seed: number, count: number): Op[] {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  return Array.from({ length: count }, (): Op => {
    const x = r();
    if (x < 0.4) return { k: 'install', name: pick(NAMES), ver: `${1 + Math.floor(r() * 3)}.${Math.floor(r() * 10)}` };
    if (x < 0.55) return { k: 'remove', name: pick(NAMES) };
    if (x < 0.85) return { k: 'enable', name: pick(NAMES), on: r() < 0.5 };
    return { k: 'restart' };
  });
}

/** Stable reorder that keeps per-extension op order: ops on different ids commute. */
function interleave(ops: Op[], seed: number): Op[] {
  const r = rng(seed);
  const queues = new Map<string, Op[]>();
  for (const op of ops) {
    const key = op.k === 'restart' ? '' : op.name;
    queues.set(key, [...(queues.get(key) ?? []), op]);
  }
  const out: Op[] = [];
  while ([...queues.values()].some((q) => q.length)) {
    const live = [...queues.values()].filter((q) => q.length);
    out.push(live[Math.floor(r() * live.length)].shift()!);
  }
  return out;
}

describe('ExtensionsService seeded sequences vs model', () => {
  for (const seed of [3, 11, 99, 2026]) {
    it(`seed ${seed}: 40 ops match model; commuted order reaches same state`, async () => {
      const ops = genOps(seed, 40);
      expect(new Set(ops.map((o) => o.k))).toEqual(new Set(['install', 'remove', 'enable', 'restart']));
      const a = await run(ops, 'a');
      const b = await run(interleave(ops, seed * 7 + 1), 'b');
      expect(b).toEqual(a);
    });
  }
});
