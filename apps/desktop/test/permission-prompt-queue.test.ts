import { describe, it, expect } from 'vitest';
import { enqueuePermission, dequeuePermission } from '../src/renderer/chrome/permissionQueue';
import type { PermissionRequestPayload } from '../src/shared/ipc';

const req = (id: string, origin = 'https://a.example', permission = 'geolocation') => ({ id, tabId: 't', origin, permission, details: {} }) as unknown as PermissionRequestPayload;

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe('permission prompt queue', () => {
  it('a second request does not hide the first; answering the first reveals the second', () => {
    let q = enqueuePermission([], req('1'));
    q = enqueuePermission(q, req('2', 'https://b.example', 'notifications'));
    expect(q[0].id).toBe('1');
    q = dequeuePermission(q, '1');
    expect(q.map((r) => r.id)).toEqual(['2']);
    expect(dequeuePermission(q, '2')).toEqual([]);
  });

  it('re-delivered ids are not shown twice; unknown ids are no-ops', () => {
    const q = enqueuePermission(enqueuePermission([], req('1')), req('1'));
    expect(q.length).toBe(1);
    expect(dequeuePermission(q, 'nope')).toEqual(q);
  });

  it('seed 36: interleaved arrivals/answers == arrive-all-then-answer, every request answerable exactly once', () => {
    const rnd = mulberry32(36);
    for (let round = 0; round < 50; round++) {
      const n = 1 + Math.floor(rnd() * 6);
      const ids = Array.from({ length: n }, (_, i) => `r${round}-${i}`);
      let q: PermissionRequestPayload[] = [];
      const answeredA: string[] = [];
      let next = 0;
      while (next < n || q.length) {
        if (next < n && (q.length === 0 || rnd() < 0.5)) q = enqueuePermission(q, req(ids[next++]));
        else { answeredA.push(q[0].id); q = dequeuePermission(q, q[0].id); }
      }
      let qb: PermissionRequestPayload[] = [];
      for (const id of ids) qb = enqueuePermission(qb, req(id));
      const answeredB: string[] = [];
      while (qb.length) { answeredB.push(qb[0].id); qb = dequeuePermission(qb, qb[0].id); }
      expect(answeredA, `round ${round}`).toEqual(ids);
      expect(answeredB).toEqual(ids);
    }
  });
});
