import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { LoopbackOAuthServer, pkcePair, base64Url } from '../src/main/oauth';

function callbackUrl(server: LoopbackOAuthServer, query: string): string {
  return `${server.redirectUri}${query}`;
}

describe('LoopbackOAuthServer settle-once and callback handling', () => {
  it('resolves with code and state on a valid callback', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    const promise = server.waitForCallback(5000);
    const res = await fetch(callbackUrl(server, '?code=auth-code-1&state=xyz'));
    expect(res.status).toBe(200);
    await expect(promise).resolves.toEqual({ code: 'auth-code-1', state: 'xyz' });
    await server.close();
  });

  it('second callback after settle is ignored (settle-once)', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    const promise = server.waitForCallback(5000);
    await fetch(callbackUrl(server, '?code=first&state=s1'));
    const second = await fetch(callbackUrl(server, '?code=second&state=s2'));
    expect(second.status).toBe(200);
    await expect(promise).resolves.toEqual({ code: 'first', state: 's1' });
    await expect(server.waitForCallback(100)).rejects.toThrow('already settled');
    await server.close();
  });

  it('error callback rejects with the Google error and description', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    const promise = server.waitForCallback(5000);
    await fetch(callbackUrl(server, '?error=access_denied&error_description=User%20declined'));
    await expect(promise).rejects.toThrow('OAuth error: access_denied (User declined)');
    await server.close();
  });

  it('missing code rejects; wrong path 404s without settling', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    const promise = server.waitForCallback(5000);
    const wrong = await fetch(`${server.redirectUri}/other`);
    expect(wrong.status).toBe(404);
    await fetch(callbackUrl(server, '?state=only'));
    await expect(promise).rejects.toThrow('missing code');
    await server.close();
  });

  it('waitForCallback times out and rejects', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    await expect(server.waitForCallback(50)).rejects.toThrow('timed out');
    await server.close();
  });

  it('abort rejects the pending wait and closes the server', async () => {
    const server = new LoopbackOAuthServer();
    await server.start();
    const promise = server.waitForCallback(5000);
    await server.abort('user gave up');
    await expect(promise).rejects.toThrow('user gave up');
  });

  it('pkcePair challenge is base64url(SHA-256(verifier)) per independent oracle', () => {
    const { verifier, challenge } = pkcePair();
    const expected = createHash('sha256').update(verifier).digest('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    expect(challenge).toBe(expected);
    expect(verifier).toHaveLength(64); // 48 bytes -> 64 base64url chars, no padding
    expect(base64Url(Buffer.from([0xfb, 0xff]))).toBe('-_8');
  });
});
