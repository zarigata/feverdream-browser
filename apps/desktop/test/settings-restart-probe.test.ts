import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-settings-restart-'));
  dirs.push(dir);
  return { dir, file: path.join(dir, 'settings.json') };
}

function restart(file: string) {
  // Fresh instance == process restart: nothing cached, load() runs from disk.
  return new SettingsServiceImpl(file);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('settings state sequence: write → restart → corrupt → defaults', () => {
  it('fresh install yields defaults and writes nothing until set()', () => {
    const { file } = setup();
    const svc = restart(file);
    expect(svc.get()).toEqual(DEFAULT_SETTINGS);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('set() survives a restart, including a hostile field sanitized on write', () => {
    const { file } = setup();
    const svc = restart(file);
    svc.set({
      themeId: 'nord-frost',
      density: 'compact',
      sidebarWidth: 260, // clamps to max 80
      homepage: 'javascript:alert(1)',
    } as never);
    const after = restart(file);
    expect(after.get().themeId).toBe('nord-frost');
    expect(after.get().density).toBe('compact');
    expect(after.get().sidebarWidth).toBe(80);
    expect(after.get().homepage).toBe(DEFAULT_SETTINGS.homepage);
  });

  it('repeated set() then restart keeps only the latest value', () => {
    const { file } = setup();
    const svc = restart(file);
    svc.set({ soundVolume: 10 }); // clamps to max 1
    svc.set({ soundVolume: 0.7 });
    svc.set({ soundVolume: 0.33 });
    expect(restart(file).get().soundVolume).toBe(0.33);
  });

  it('corrupt JSON on disk falls back to defaults and next set() repairs the file', () => {
    const { file } = setup();
    restart(file).set({ themeId: 'nord-frost' });
    fs.writeFileSync(file, '{"themeId": "trunc', 'utf8');
    const recovered = restart(file);
    expect(recovered.get()).toEqual(DEFAULT_SETTINGS);
    recovered.set({ density: 'spacious' });
    const reparsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(reparsed.density).toBe('spacious');
    expect(restart(file).get().density).toBe('spacious');
  });

  it('array / scalar / null saves fall back to defaults', () => {
    for (const bad of ['[1,2,3]', '42', '"hello"', 'null']) {
      const { file } = setup();
      fs.writeFileSync(file, bad, 'utf8');
      expect(restart(file).get()).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('orphan tmp file from an interrupted write is reaped and last good save wins', () => {
    const { file } = setup();
    restart(file).set({ themeId: 'nord-frost', soundVolume: 0.44 });
    // Simulate crash between tmp write and rename: orphan tmp with newer data.
    const orphan = `${file}.tmp-99999-1700000000000-xyz`;
    fs.writeFileSync(orphan, JSON.stringify({ themeId: 'never-committed' }), 'utf8');
    const after = restart(file);
    expect(after.get().themeId).toBe('nord-frost');
    expect(after.get().soundVolume).toBe(0.44);
    expect(fs.existsSync(orphan)).toBe(false);
    // No stray tmp files remain after load.
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith('settings.json.tmp-'))).toEqual([]);
  });

  it('reset() restores defaults persistently', () => {
    const { file } = setup();
    const svc = restart(file);
    svc.set({ themeId: 'nord-frost', density: 'compact' });
    svc.reset();
    expect(restart(file).get()).toEqual(DEFAULT_SETTINGS);
  });
});
