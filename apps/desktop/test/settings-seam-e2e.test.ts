import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

describe('SettingsService integration seam', () => {
  it('corrupt file falls back to defaults, set() heals it, listener observes normalized values', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sete2e-'));
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{not json');
    const svc = new SettingsServiceImpl(file);
    expect(svc.get().themeId).toBe('midnight-studio');
    expect(fs.readdirSync(dir).sort()).toEqual(['settings.json', 'settings.json.corrupt']);
    const seen: string[] = [];
    svc.subscribe((next) => seen.push(next.density));
    const result = svc.set({ density: 'spacious', sidebarWidth: 999, themeId: 'gx-neon', homepage: 'file:///etc/passwd' });
    expect(result.density).toBe('spacious');
    expect(result.sidebarWidth).toBe(80);
    expect(result.themeId).toBe('midnight-studio');
    expect(result.homepage).toBe('feverdream://newtab');
    expect(seen).toEqual(['spacious']);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).density).toBe('spacious');
    expect(fs.readdirSync(dir).sort()).toEqual(['settings.json', 'settings.json.corrupt']);
  });
  it('sequence: set A then B, and B then A, converge to the same state', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setseq-'));
    const a = new SettingsServiceImpl(path.join(dir, 'a.json'));
    const b = new SettingsServiceImpl(path.join(dir, 'b.json'));
    a.set({ density: 'compact' }); a.set({ soundVolume: 0.25 });
    b.set({ soundVolume: 0.25 }); b.set({ density: 'compact' });
    expect(a.get()).toEqual(b.get());
  });
});
