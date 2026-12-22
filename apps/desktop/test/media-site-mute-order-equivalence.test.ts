import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';
import type { AppContext } from '../src/main/contracts';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function world(tabSites: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
  const db = new Db(path.join(dir, 'm.db'));
  cleanup.push(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const tabs = tabSites.map((s, i) => ({ id: `t${i}`, url: `https://${s.toLowerCase()}/watch`, isMuted: false }));
  const ctx = {
    db,
    bus: { emit() {} },
    tabs: {
      get: (id: string) => tabs.find((t) => t.id === id) ?? null,
      list: () => tabs,
      setMuted: async (id: string, m: boolean) => { tabs.find((t) => t.id === id)!.isMuted = m; },
      getTabWebContents: () => null,
    },
  } as unknown as AppContext;
  const media = new MediaService(ctx);
  return { media, tabs };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const shape = (w: ReturnType<typeof world>) => ({
  items: w.media.list().map((m) => `${m.tabId}:${m.muted}`).sort(),
  tabs: w.tabs.map((t) => `${t.id}:${t.isMuted}`),
  prefs: w.media.sitePrefs(),
});

describe('site mute preference: report-then-mute == mute-then-report (seed 31)', () => {
  it('seeded rounds with mixed host casing reach identical states', async () => {
    const rnd = mulberry32(31);
    const hosts = ['video.example', 'Music.Example', 'news.example'];
    for (let round = 0; round < 40; round++) {
      const sites = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => hosts[Math.floor(rnd() * hosts.length)]);
      const target = hosts[Math.floor(rnd() * hosts.length)];
      const prefCase = rnd() < 0.5 ? target.toUpperCase() : target.toLowerCase();
      const want = rnd() < 0.7;
      const a = world(sites);
      const b = world(sites);
      const report = (w: ReturnType<typeof world>) => sites.forEach((s, i) => w.media.update(`t${i}`, { site: s, title: `v${i}`, playing: true, muted: false }));
      report(a); a.media.setSiteMuted(prefCase, want);
      b.media.setSiteMuted(prefCase, want); report(b);
      await settle();
      expect(shape(a), `round ${round} ${sites} ${prefCase}=${want}`).toEqual(shape(b));
      const key = target.toLowerCase();
      sites.forEach((s, i) => {
        if (want && s.toLowerCase() === key) {
          expect(a.media.list().find((m) => m.tabId === `t${i}`)!.muted, `round ${round} t${i}`).toBe(true);
          expect(a.tabs[i].isMuted).toBe(true);
        }
      });
    }
  });

  it('mute -> unmute ends fully unmuted whether media reported before, between or after (seed 31)', async () => {
    const rnd = mulberry32(3131);
    for (let round = 0; round < 30; round++) {
      const sites = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => (rnd() < 0.5 ? 'Video.Example' : 'video.example'));
      const runs = (['before', 'between', 'after'] as const).map((when) => {
        const w = world(sites);
        const report = () => sites.forEach((s, i) => w.media.update(`t${i}`, { site: s, title: `v${i}`, playing: true, muted: false }));
        if (when === 'before') report();
        w.media.setSiteMuted('video.example', true);
        if (when === 'between') report();
        w.media.setSiteMuted('VIDEO.EXAMPLE', false);
        if (when === 'after') report();
        return w;
      });
      await settle();
      for (const w of runs) {
        expect(w.media.list().every((m) => !m.muted), `round ${round}`).toBe(true);
        expect(w.tabs.every((t) => !t.isMuted), `round ${round}`).toBe(true);
        expect(w.media.sitePrefs()).toEqual({ 'video.example': { muted: false } });
      }
    }
  });
});
