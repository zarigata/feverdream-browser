import { describe, it, expect } from 'vitest';
import { LoopbackOAuthServer, pkcePair, base64Url } from '../src/main/oauth';

async function hit(redirectUri: string, query: string): Promise<number> {
  const res = await fetch(`${redirectUri}${query}`, { redirect: 'manual' });
  const status = res.status;
  await res.arrayBuffer();
  return status;
}

describe('LoopbackOAuthServer timeout and settle boundaries', () => {
  it('happy path: code + state returned, second callback is a no-op (settled)', async () => {
    const server = new LoopbackOAuthServer();
    const uri = await server.start();
    const waiting = server.waitForCallback(10_000);
    expect(await hit(uri, '?code=abc123&state=xyz')).toBe(200);
    expect(await waiting).toEqual({ code: 'abc123', state: 'xyz' });
    // Settled: a second callback gets a response but cannot re-settle.
    await hit(uri, '?code=other&state=other');
    await expect(server.waitForCallback(10)).rejects.toThrow(/already settled/);
    await server.close();
  });

  it('error callback rejects with the error; missing code rejects distinctly', async () => {
    const s1 = new LoopbackOAuthServer();
    const u1 = await s1.start();
    const w1 = s1.waitForCallback(10_000);
    await hit(u1, '?error=access_denied&error_description=User%20denied');
    await expect(w1).rejects.toThrow(/OAuth error: access_denied/);
    await s1.close();
    const s2 = new LoopbackOAuthServer();
    const u2 = await s2.start();
    const w2 = s2.waitForCallback(10_000);
    await hit(u2, '?state=only');
    await expect(w2).rejects.toThrow(/missing code/);
    await s2.close();
  });

  it('timeoutMs -1/0/+1 frames: 0 rejects immediately, 1 rejects fast, generous waits resolve', async () => {
    const s0 = new LoopbackOAuthServer();
    await s0.start();
    await expect(s0.waitForCallback(0)).rejects.toThrow(/timed out/);
    await s0.close();
    const s1 = new LoopbackOAuthServer();
    const u1 = await s1.start();
    await expect(s1.waitForCallback(1)).rejects.toThrow(/timed out/);
    await s1.close();
    const s2 = new LoopbackOAuthServer();
    const u2 = await s2.start();
    const w = s2.waitForCallback(10_000);
    await hit(u2, '?code=fast&state=s');
    expect((await w).code).toBe('fast');
    await s2.close();
  });

  it('abort rejects pending wait and closes; wrong path 404 does not settle', async () => {
    const server = new LoopbackOAuthServer();
    const uri = await server.start();
    const waiting = server.waitForCallback(10_000);
    expect(await hit(uri.replace('/callback', '/nope'), '')).toBe(404);
    await server.abort('cancelled by user');
    await expect(waiting).rejects.toThrow(/cancelled by user/);
  });

  it('PKCE pair shape: 48-byte verifier, 32-byte challenge, base64url alphabet only', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(verifier, 'base64url')).toHaveLength(48);
    expect(Buffer.from(challenge, 'base64url')).toHaveLength(32);
    expect(base64Url(Buffer.from([0xfb, 0xff]))).toBe('-_8');
  });
});
