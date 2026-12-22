import { describe, it, expect, afterEach } from 'vitest';
import { LoopbackOAuthServer, pkcePair, base64Url } from '../src/main/oauth';
import { createHash } from 'node:crypto';

const servers: LoopbackOAuthServer[] = [];
async function mk() {
  const s = new LoopbackOAuthServer();
  await s.start();
  servers.push(s);
  return s;
}
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); });

const get = async (uri: string) => { const r = await fetch(uri); return r.status; };

describe('OAuth loopback 267', () => {
  it('happy path: code+state resolves, second wait rejects (already settled)', async () => {
    const s = await mk();
    const p = s.waitForCallback(5000);
    expect(await get(`${s.redirectUri}?code=abc&state=xyz`)).toBe(200);
    expect(await p).toEqual({ code: 'abc', state: 'xyz' });
    await expect(s.waitForCallback(1000)).rejects.toThrow('already settled');
  });

  it('boundary: missing code rejects; 404 on other path, then callback still works', async () => {
    const s = await mk();
    const p = s.waitForCallback(5000);
    expect(await get(`${s.redirectUri.replace('/callback', '/nope')}`)).toBe(404);
    expect(await get(`${s.redirectUri}?state=x`)).toBe(200);
    await expect(p).rejects.toThrow('missing code');
  });

  it('error callback rejects with OAuth error; XSS escaped in HTML', async () => {
    const s = await mk();
    const p = s.waitForCallback(5000);
    const res = await fetch(`${s.redirectUri}?error=access_denied&error_description=<b>no</b>`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('<b>no</b>');
    expect(html).toContain('&lt;b&gt;');
    await expect(p).rejects.toThrow(/OAuth error: access_denied/);
  });

  it('double callback settles exactly once (first wins)', async () => {
    const s = await mk();
    const p = s.waitForCallback(5000);
    await get(`${s.redirectUri}?code=first&state=s`);
    await get(`${s.redirectUri}?code=second&state=s`);
    expect((await p).code).toBe('first');
  });

  it('timeout -1/0/+1 frames: 0ms rejects immediately-ish, 50ms fires after wait', async () => {
    const s0 = await mk();
    await expect(s0.waitForCallback(0)).rejects.toThrow('timed out');
    const s1 = await mk();
    const t0 = Date.now();
    await expect(s1.waitForCallback(50)).rejects.toThrow('timed out');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40);
  });

  it('pkcePair: verifier 64 chars base64url, challenge = SHA256(verifier)', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toHaveLength(64);
    expect(verifier).not.toMatch(/[+/=]/);
    expect(challenge).toBe(base64Url(createHash('sha256').update(verifier).digest()));
    expect(pkcePair().verifier).not.toBe(verifier);
  });
});
