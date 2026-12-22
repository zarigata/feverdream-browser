import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.resolve(__dirname, '../src/main/security.ts'), 'utf8');

describe('security.ts PERMISSION_NAMES / ASKABLE vs Rust permissions.rs', () => {
  it('every ASKABLE entry has a label; fullscreen/openExternal labeled but not askable', () => {
    const namesBlock = src.slice(src.indexOf('PERMISSION_NAMES'), src.indexOf('const ASKABLE'));
    const askableBlock = src.slice(src.indexOf('const ASKABLE'), src.indexOf('export function configureSessionHardening'));
    const askable = [...askableBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const labeled = [...namesBlock.matchAll(/(\w+):/g)].map((m) => m[1]).filter((n) => n !== 'const');
    expect(askable).toContain('camera');
    expect(askable).toContain('windowManagement');
    expect(askable).not.toContain('fullscreen');
    expect(askable).not.toContain('openExternal');
    for (const a of askable) expect(labeled).toContain(a);
    expect(labeled).toContain('fullscreen');
    expect(labeled).toContain('openExternal');
    expect(labeled).toContain('clipboardSanitizedWrite');
  });

  it('handlePermissionRequest falls back to allow only for media/camera/microphone/notifications', () => {
    const allowSet = src.match(/const allow = ([^;]+);/);
    expect(allowSet![1]).toBe("permission === 'media' || permission === 'camera' || permission === 'microphone' || permission === 'notifications'");
  });

  it('safeSession is defined but has no callers (dead code, Rust safe_partition unused too)', () => {
    expect(src).toContain('export function safeSession');
    const callers: string[] = [];
    const dir = path.resolve(__dirname, '../src');
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.ts')) continue;
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      if (f !== 'security.ts' && /safeSession\s*\(/.test(text)) callers.push(f);
    }
    expect(callers).toEqual([]);
  });
});
